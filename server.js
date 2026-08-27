// 경로: server/server.js
// 수정: 2026-03-16 04:13
// - is_active 컬럼 반영
//   · 로그인: is_active=false → '비활성 계정' 오류 (is_locked 는 로그인실패 전용 유지)
//   · 협업 쿼리: is_locked=FALSE → is_active=TRUE 로 변경 (7곳)
//   · 대시보드 통계: inactive_users 추가
//   · 관리자 users API: is_active 컬럼 조회 추가
//   · stats API: inactive_users 추가

/**
 * @file    talk/server/server.js
 * tenants: id(UUID), tenant_id(VARCHAR), tenant_name(VARCHAR), is_active
 * users:   id(UUID), tenant_id(UUID→tenants.id), is_active, is_locked, login_fail_count, last_login_at
 */

const express   = require('express');
const { setupSwagger } = require('./swagger/index');
const http      = require('http');
const WebSocket = require('ws');
const rateLimit = require('express-rate-limit');
const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const { v4: uuidv4, v5: uuidv5 } = require('uuid');
const multer    = require('multer');
const cors      = require('cors');
const path      = require('path');
const fs        = require('fs');
const crypto    = require('crypto');
const { Pool }  = require('pg');

// ── 서버 로거 ──────────────────────────────────────────────────
// LOG_LEVEL: error | warn | info | debug (기본 info)
const LOG_LEVEL = (process.env.LOG_LEVEL || 'info').toLowerCase()
const LEVELS = { error:0, warn:1, info:2, debug:3 }
const lvl = LEVELS[LOG_LEVEL] ?? 2

const log = {
  error: (...a) => console.error(`[ERROR] ${new Date().toISOString()}`, ...a),
  warn:  (...a) => lvl >= 1 && console.warn(`[WARN]  ${new Date().toISOString()}`, ...a),
  info:  (...a) => lvl >= 2 && console.log(`[INFO]  ${new Date().toISOString()}`, ...a),
  debug: (...a) => lvl >= 3 && console.log(`[DEBUG] ${new Date().toISOString()}`, ...a),
}
console.log(`[INFO]  서버 로그 레벨: ${LOG_LEVEL.toUpperCase()} (LOG_LEVEL 환경변수로 변경 가능)`)
const webpush   = require('web-push');

// ── Firebase Admin SDK (FCM 발송용) ───────────────────────────
// .env 의 FIREBASE_SA_KEY 에 서비스 계정 JSON 파일 경로 지정
//   미설정 시 FCM 발송 비활성화 (Web Push 만 동작)
//   파일은 컨테이너 내부 경로 기준 — docker-compose.yml volumes 로 마운트
const firebaseAdmin = require('firebase-admin');
let fcmReady = false;
if (process.env.FIREBASE_SA_KEY) {
  try {
    const sa = require(process.env.FIREBASE_SA_KEY);
    firebaseAdmin.initializeApp({
      credential: firebaseAdmin.credential.cert(sa),
    });
    fcmReady = true;
    log.info('[fcm] Firebase Admin 초기화 완료 — projectId:', sa.project_id);
  } catch (e) {
    log.error('[fcm] Firebase Admin 초기화 실패:', e.message);
  }
} else {
  log.warn('[fcm] FIREBASE_SA_KEY 미설정 — FCM 푸시 비활성화 (Web Push 만 동작)');
}

// ── [NEW 2026-06-13] VoIP(APNs) Provider — iOS 통화 수신화면(CallKit) 전용 ──
//   Firebase Admin 으로는 VoIP 푸시를 못 보냄 → node-apn 으로 직접 apns-push-type:voip 발송.
const CALL_UUID_NS = '6ba7b811-9dad-11d1-80b4-00c04fd430c8'; // Flutter Uuid().v5 네임스페이스와 동일
/** roomId → 결정적 CallKit 세션 id. Flutter CallKitService.callIdForRoom / AppDelegate 와 일치해야
 *  수락(setCallConnected)·종료(endCall)가 같은 세션을 가리킨다. */
function callIdForRoom(roomId) { return uuidv5(String(roomId), CALL_UUID_NS); }

let apnLib  = null;
let apnVoip = null;
const APNS_VOIP_TOPIC = (process.env.APNS_BUNDLE_ID || 'com.kfs.assettalk.app') + '.voip';
if (process.env.APNS_KEY_PATH && process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID) {
  try {
    apnLib  = require('@parse/node-apn'); // npm i @parse/node-apn
    apnVoip = new apnLib.Provider({
      token: {
        key:    process.env.APNS_KEY_PATH,  // 예: ./certs/AuthKey_7FPFB72Q8A.p8
        keyId:  process.env.APNS_KEY_ID,    // 7FPFB72Q8A
        teamId: process.env.APNS_TEAM_ID,   // 3P4MW5FQGP
      },
      // TestFlight/스토어 빌드 = true(api.push.apple.com)
      // Xcode 디버그 실기기 = false(api.sandbox.push.apple.com)  ← 불일치 시 BadDeviceToken
      production: process.env.APNS_PRODUCTION !== 'false',
    });
    log.info('[apns-voip] Provider 초기화 완료 — topic:', APNS_VOIP_TOPIC,
             'env:', (process.env.APNS_PRODUCTION !== 'false') ? 'production' : 'sandbox');
  } catch (e) {
    log.error('[apns-voip] 초기화 실패(통화수신 VoIP 비활성):', e.message);
  }
} else {
  log.warn('[apns-voip] APNS_* 미설정 — iOS VoIP 통화수신 비활성화');
}

const nodemailer = require('nodemailer');
const ML         = require('./lib/mail-templates');

const JWT_SECRET    = process.env.JWT_SECRET    || 'talk_secret_2024';

// ── Gmail SMTP 메일러 ──────────────────────────────────────────
// Office365 SMTP (.env: MAIL_USER=info@k-fs.co.kr  MAIL_PASS=비밀번호)
// MAIL_USER 미설정 시 메일 기능 비활성화 (서버 기동은 정상)
const mailer = process.env.MAIL_USER
  ? nodemailer.createTransport({
      host: process.env.MAIL_HOST || 'smtp.office365.com',
      port: parseInt(process.env.MAIL_PORT || '587', 10),
      secure: false,
      auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS },
      tls: { rejectUnauthorized: false },  // Office365 호환
    })
  : null;

if (mailer) {
  mailer.verify(err => {
    if (err) log.error('[mail] Office365 SMTP 연결 실패:', err.message);
    else     log.debug('[mail] Office365 SMTP 연결 성공 —', process.env.MAIL_USER);
  });
} else {
  log.warn('[mail] MAIL_USER 미설정 — 이메일 발송 비활성화 (find-pw 화면 표시 모드)');
}

// ── ERP DB Pool (SSO 전용 — tmp_token 조회 + 비밀번호 복호화) ───
const erpSsoPool = process.env.ERP_HOST
  ? new (require('pg').Pool)({
      host:     process.env.ERP_HOST,
      port:     parseInt(process.env.ERP_PORT || '5432', 10),
      database: process.env.ERP_DB   || 'kfiamdb',
      user:     process.env.ERP_USER || 'aiuser',
      password: process.env.ERP_PASS,
      connectionTimeoutMillis: 8000,
      max: 3,
    })
  : null;

// ── 메일 발송 헬퍼 — mailer 없으면 콘솔 출력만
async function sendMail({ to, subject, html }) {
  if (!mailer) {
    log.debug(`[mail:dev] TO: ${to} | SUBJECT: ${subject}`);
    return;
  }
  await mailer.sendMail({ from: process.env.MAIL_FROM || 'talk <no-reply>', to, subject, html });
}
const VAPID_PUBLIC  = process.env.VAPID_PUBLIC  || 'BB5yRXj1y1yBnuIVXAwwiqZWDUavX-XMMyx9Obrzsx_fPe7_Vr-DrBHJEI9kIp0O1EYHJzv6MqFNtl-Kc-Zcizk';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE || 'LQVbX1h-TBOVZKEMk7qz4su4Xb8uzPE3ZI_OLgO3UB8';
webpush.setVapidDetails('mailto:admin@talk.com', VAPID_PUBLIC, VAPID_PRIVATE);
const PORT          = parseInt(process.env.PORT || '8080', 10);
const MAX_FILE_SIZE = parseInt(process.env.MAX_FILE_SIZE || String(50 * 1024 * 1024), 10);
const NODE_ENV      = process.env.NODE_ENV || 'development';
const MAX_FAIL      = 5;

const pool = new Pool({
  host:     process.env.POSTGRES_HOST     || 'localhost',
  port:     parseInt(process.env.POSTGRES_PORT || '5432', 10),
  database: process.env.POSTGRES_DB       || 'talk',
  user:     process.env.POSTGRES_USER     || 'talk',
  password: process.env.POSTGRES_PASSWORD || 'talk_pass',
  max: 20, idleTimeoutMillis: 15000, connectionTimeoutMillis: 5000, // [PERF] max 증가, idle 단축
});

const query = (text, params) => pool.query(text, params);

// ── 전역 에러 로깅 (docker logs에서 보임) ──────────────────
process.on('uncaughtException', (err) => {
  log.error('[FATAL] uncaughtException:', err.message, err.stack)
})
process.on('unhandledRejection', (reason) => {
  log.error('[FATAL] unhandledRejection:', reason)
})

const app    = express();
// nginx 리버스 프록시 뒤에서 실행 — X-Forwarded-For 신뢰 (rate-limit IP 식별)
app.set('trust proxy', 1);
const server = http.createServer(app);

// ── API 요청/응답 로깅 ───────────────────────────────────────
app.use((req, res, next) => {
  const start = Date.now()
  res.on('finish', () => {
    const ms = Date.now() - start
    const level = res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO'
    if (level !== 'INFO' || req.url.includes('/health') === false) {
      log.debug(`[${level}] ${req.method} ${req.url} ${res.statusCode} (${ms}ms)`)
    }
  })
  next()
})
const wss    = new WebSocket.Server({ noServer: true, maxPayload: 10 * 1024 * 1024 }); // 10MB

// ── WS 전역 에러 핸들러: 개별 연결 오류가 프로세스를 죽이지 않도록 ──
wss.on('connection', (ws) => {
  // [2026-06-12] WS keepalive — 백그라운드 탭/최소화/모바일 백그라운드에서도 연결 유지.
  //   서버가 30초마다 protocol-level ping → 브라우저/OS 가 JS 타이머 throttle 상태에서도
  //   자동으로 pong 응답 → 프록시·NAT idle-timeout 으로 끊겨 offline 처리되는 것 방지.
  //   (앱 레벨 set_status:background 와 함께 — background 유저를 online(통화가능)으로 유지)
  ws.isAlive = true
  ws.on('pong', () => { ws.isAlive = true })
  ws.on('error', (err) => {
    // 1009: Max payload / 1002: Protocol error 등 무시
    if (err.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') {
      log.warn('[WS] payload too large — disconnecting client')
      try { ws.terminate() } catch {}
    } else {
      log.warn('[WS] client error:', err.code || err.message)
    }
  })
})

// [2026-06-12] 30초 주기 ping. 직전 주기에 pong 미수신(죽은 연결)이면 terminate → close 핸들러가 정리.
const _wsHeartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) { try { ws.terminate() } catch {} ; return }
    ws.isAlive = false
    try { ws.ping() } catch {}
  })
}, 30000)
wss.on('close', () => clearInterval(_wsHeartbeat))

// [FIX] 쿠키에서 at_session 파싱 유틸
function parseCookieToken(cookieStr) {
  if (!cookieStr) return null
  const match = cookieStr.split(';').map(s => s.trim()).find(s => s.startsWith('at_session='))
  return match ? decodeURIComponent(match.slice('at_session='.length)) : null
}

server.on('upgrade', (req, socket, head) => {
  if (req.url === '/ws') {
    // [FIX] 쿠키에서 토큰 미리 검증 — auth 메시지 없이도 인증 가능
    const cookieToken = parseCookieToken(req.headers.cookie)
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req, cookieToken))
  } else {
    socket.destroy()
  }
});

log.debug(`🚀 talk | env:${NODE_ENV} | port:${PORT}`);
const sessions = new Map();
// [PERF] userId → Set<ws> 역방향 Map — O(1) 온라인 탐색
const onlineByUser = new Map();
// [NEW 2026-04-24] 사용자별 실시간 상태 — 'in_call' | 'in_lecture' | null(=online)
// userId(string) → 'in_call' | 'in_lecture'
// 없으면 접속 중이면 'online', 아니면 'offline'로 클라이언트가 해석
const userStatuses = new Map();

// [NEW 2026-06-25] 계정당 전체 1세션(통화/강의 무관) — 뺏기(B) 정책 레지스트리.
//   userId(string) -> { roomId, roomName, deviceId, mode, joinedAt }
//   livekit-token 발급 시점에 검사: 다른 기기/다른 방의 기존 세션이 있으면
//   이전 기기에 call_taken_over 통지 + LiveKit 강제 퇴장 + DB 세션 종료.
const activeMediaSessions = new Map();

// [NEW] 백그라운드 사용자 Set — WS 연결은 있지만 앱이 백그라운드 상태
// onlineByUser 에는 포함되어 있으나 UI상 'background' 로 표시 (통화 가능)
const backgroundUsers = new Set();
function _setUserStatus(userId, status) {
  const k = String(userId)
  const prev = userStatuses.get(k)
  if (status === null || status === undefined) {
    userStatuses.delete(k)
  } else {
    userStatuses.set(k, status)
  }
  // 변경된 경우만 브로드캐스트
  const cur = userStatuses.get(k) || null
  if (prev !== cur) {
    const msg = JSON.stringify({ type:'user_status_changed', userId: k, status: cur })
    wss.clients.forEach(c => {
      if (c.readyState === WebSocket.OPEN) c.send(msg)
    })
  }
}
function _addOnline(ws, userId) {
  const k = String(userId)
  if (!onlineByUser.has(k)) onlineByUser.set(k, new Set())
  onlineByUser.get(k).add(ws)
}
function _removeOnline(ws, userId) {
  const k = String(userId)
  const s = onlineByUser.get(k)
  if (!s) return; s.delete(ws)
  if (s.size === 0) onlineByUser.delete(k)
}

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

// [NEW 2026-06-24] 업로드 경로 용도별 분리
//   uploads/chat               — 채팅방 첨부 파일/이미지
//   uploads/recordings/system  — 시스템 암호화 녹취 (.enc)
//   uploads/recordings/user    — 사용자별 녹취 파일 (.wav)
//   ※ 프로필 이미지는 DB Base64 저장 방식 유지 (파일 미생성)
const CHAT_DIR        = path.join(uploadsDir, 'chat');
const REC_SYSTEM_DIR  = path.join(uploadsDir, 'recordings', 'system');
const REC_USER_DIR    = path.join(uploadsDir, 'recordings', 'user');
for (const d of [CHAT_DIR, REC_SYSTEM_DIR, REC_USER_DIR]) {
  try { fs.mkdirSync(d, { recursive: true }); } catch {}
}

const storage = multer.diskStorage({
  destination: CHAT_DIR,  // [CHANGE 2026-06-24] 채팅 첨부는 uploads/chat 하위 저장
  filename: (req, file, cb) => {
    // 한글/공백 등 특수문자 파일명 문제 방지 — UUID + 확장자만 사용
    const ext = path.extname(Buffer.from(file.originalname, 'latin1').toString('utf8')).toLowerCase() || '.bin';
    cb(null, `${uuidv4()}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: MAX_FILE_SIZE } });

// 아바타 multer → avatarMemUpload (메모리 저장, Base64 DB 방식)으로 대체됨

// CORS 허용 origin 목록
// CLIENT_URL: 웹 브라우저 접속 URL
// 'https://localhost',  : Capacitor 6 Android 기본
// capacitor://localhost: Android 앱 (Capacitor WebView)
// http://localhost: iOS 시뮬레이터
const _allowedOrigins = [
  process.env.CLIENT_URL,
  'https://talk.k-fs.co.kr',          // [FIX 2026-06-15] 운영 웹/Electron 접속 도메인
  'https://talk.k-fs.co.kr:50443',    // 운영 서버 포트 명시 접속
  'https://localhost', 
  'capacitor://localhost',
  'http://localhost',
  'ionic://localhost',
].filter(Boolean)

// [FIX 2026-06-15] 자사 도메인(k-fs.co.kr, 서브도메인·포트 무관)은 CORS 허용.
//   Electron(web) 렌더러 origin 이 https://talk.k-fs.co.kr 로 들어와 거부되던 문제 해결.
function _isTrustedOrigin(origin) {
  try {
    const u = new URL(origin)
    const okProto = u.protocol === 'https:' || u.protocol === 'http:'
    const okHost  = u.hostname === 'k-fs.co.kr' || u.hostname.endsWith('.k-fs.co.kr')
    return okProto && okHost
  } catch { return false }
}

app.use(cors({
  origin: (origin, cb) => {
    // origin 없음 = 서버간 직접 요청 (curl 등) / Electron file:// 로드 → 허용
    if (!origin) return cb(null, true)
    if (_allowedOrigins.includes(origin)) return cb(null, true)
    // 자사 도메인(k-fs.co.kr)은 항상 허용
    if (_isTrustedOrigin(origin)) return cb(null, true)
    // CLIENT_URL 미설정 시 전체 허용
    if (!process.env.CLIENT_URL) return cb(null, true)
    cb(new Error(`CORS: origin '${origin}' not allowed`))
  },
  credentials: true,
}));
app.use(express.json());
app.use('/uploads', express.static(uploadsDir));

// ── Rate Limiting — 인증 엔드포인트 브루트포스 방어 ──────────────
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15분
  max: 50,                   // 창당 최대 50회
  standardHeaders: true,
  legacyHeaders: false,
  message: (req, res) => { res.status(429).json({ error: '로그인 요청이 너무 많습니다. 15분 후 다시 시도해 주세요.' }) },
  // 내부망(사설IP) Rate Limit 제외
  skip: (req) => {
    const ip = req.ip || req.connection?.remoteAddress || ''
    return ip === '127.0.0.1' || ip === '::1' ||
           ip.startsWith('10.') ||
           ip.startsWith('192.168.') ||
           (ip.startsWith('172.') && (() => {
             const b = parseInt(ip.split('.')[1])
             return b >= 16 && b <= 31
           })())
  },
});
app.use('/api/login',   authLimiter);
app.use('/api/find-pw', authLimiter);
app.use('/api/find-id', authLimiter);
app.use('/api/register', rateLimit({
  windowMs: 60 * 60 * 1000, // 1시간
  max: 10,
  message: { error: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.' },
}));

// ── 기존 파일 경로 avatar_base64 → Base64 DB 마이그레이션 ──────
// 서버 시작 시 1회 실행: /uploads/... 경로 저장분을 Base64로 변환
(async () => {
  try {
    const { rows } = await query(
      `SELECT id, avatar_base64 FROM users
       WHERE avatar_base64 IS NOT NULL AND avatar_base64 LIKE '/uploads/%'`
    );
    let converted = 0, cleared = 0;
    for (const row of rows) {
      const filePath = path.join(__dirname, row.avatar_base64.replace(/^\//, ''));
      if (fs.existsSync(filePath)) {
        try {
          const buf = fs.readFileSync(filePath);
          const ext = path.extname(filePath).toLowerCase();
          const mimeMap = { '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.png':'image/png', '.gif':'image/gif', '.webp':'image/webp' };
          const mime = mimeMap[ext] || 'image/jpeg';
          const base64 = `data:${mime};base64,${buf.toString('base64')}`;
          await query('UPDATE users SET avatar_base64=$1 WHERE id=$2', [base64, row.id]);
          fs.unlinkSync(filePath); // 변환 후 파일 삭제
          converted++;
        } catch(e) {
          await query('UPDATE users SET avatar_base64=NULL WHERE id=$1', [row.id]);
          cleared++;
        }
      } else {
        await query('UPDATE users SET avatar_base64=NULL WHERE id=$1', [row.id]);
        cleared++;
      }
    }
    if (converted > 0) log.debug(`[avatar-migrate] 파일→Base64 변환 ${converted}건 완료`);
    if (cleared > 0) log.debug(`[avatar-migrate] 파일 없음 초기화 ${cleared}건`);
  } catch(e) { log.warn('[avatar-migrate]', e.message); }
})();

const clientDir = path.join(__dirname, 'client');
if (fs.existsSync(clientDir)) {
  app.use('/assets', express.static(path.join(clientDir, 'assets')));
  app.use(express.static(clientDir));  // favicon.svg 등 public 루트 파일 서빙
  app.get(/^(?!\/api|\/uploads|\/health|\/ws).*$/, (req, res) => {
    res.sendFile(path.join(clientDir, 'index.html'));
  });
}



// ── 별칭순번 배정 헬퍼 ──────────────────────────────────────────
// 같은 테넌트 내 동명이인 발생 시 순번 자동 배정
// 고유 이름 → alias_seq=0 / 중복 → 1, 2, 3...
async function getNextAliasSeq(client, tenantId, username, excludeUserId = null) {
  const excl = excludeUserId ? 'AND id != $3' : ''
  const params = excludeUserId ? [tenantId, username, excludeUserId] : [tenantId, username]
  const { rows } = await client.query(
    `SELECT id, alias_seq, created_at FROM users
     WHERE tenant_id=$1 AND username=$2 ${excl}
     ORDER BY created_at ASC`,
    params
  )
  if (rows.length === 0) return 0
  const hasZero = rows.some(r => (r.alias_seq || 0) === 0)
  if (hasZero) {
    for (let i = 0; i < rows.length; i++) {
      await client.query('UPDATE users SET alias_seq=$1 WHERE id=$2', [i + 1, rows[i].id])
    }
    return rows.length + 1
  }
  return Math.max(...rows.map(r => r.alias_seq)) + 1
}

// ── 표시 이름 헬퍼 ────────────────────────────────────────────
function userDisplayName(username, aliasSeq) {
  const seq = Number(aliasSeq) || 0
  return seq > 0 ? `${username}(${seq})` : username
}

// JWT displayName에서 (0) 제거 — 과거 잘못 발급된 토큰 방어
function cleanDisplayName(displayName, username) {
  if (!displayName) return username || '사용자'
  // "(0)" 패턴 제거
  return displayName.replace(/\(0\)$/, '') || username || '사용자'
}

// [FIX 2026-04-30 v24] 이메일 대소문자 무시 정규화 헬퍼
//   사양: aaa@test.com 과 AAA@test.com 은 같은 이메일로 취급
//   적용: 모든 진입점(로그인/회원가입/find-pw/find-id 등)에서 입력 즉시 호출
//   효과: DB 저장값과 비교값이 모두 lowercase 로 통일되어
//        대문자 변형 입력으로 인한 중복 행 생성 차단
function normalizeEmail(email) {
  if (email == null) return ''
  return String(email).trim().toLowerCase()
}

// ── Health ─────────────────────────────────────────────────────
app.get('/health', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT (SELECT COUNT(*) FROM tenants) AS tenants,
             (SELECT COUNT(*) FROM users)   AS users,
             (SELECT COUNT(*) FROM rooms)   AS rooms`);
    res.json({ status:'ok', uptime:Math.floor(process.uptime()),
      tenants:Number(rows[0].tenants), users:Number(rows[0].users),
      rooms:Number(rows[0].rooms), connections:wss.clients.size,
      timestamp:new Date().toISOString() });
  } catch (e) { res.status(503).json({ status:'error', message:e.message }); }
});

// ── Auth 미들웨어 ──────────────────────────────────────────────

// ── 비회원 판별 헬퍼 ────────────────────────────────────────
// is_erp_member=FALSE 인 유저 = 자가가입 비회원
// 비회원은 타인을 초대할 수 없고, 초대받을 수만 있음
async function isNonMember(userId) {
  // member_type=9 인 경우만 비회원으로 판단
  // (is_erp_member=FALSE는 일반회원(2)도 해당되므로 사용하지 않음)
  try {
    const { rows } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`, [userId]
    )
    if (!rows.length) return false
    return Number(rows[0].member_type) === 9
  } catch {
    return false
  }
}

// ── [v3 2026-04-28] 사용자 계정 유형 판별 헬퍼 ────────────────────
// 반환값: 'system' | 'erp' | 'partner' | 'guest' | 'unknown'
//   system  : member_type=0  (관리자 봇 등)
//   erp     : member_type=1  (사내 ERP 회원)
//   partner : member_type=2  (외부 파트너 — 초대받아 가입)
//   guest   : member_type=9  (1회성 게스트 — 임시 링크로 가입)
//
// 사용 정책:
//   - erp     : 모든 권한 (멤버 추가, 1회성 링크 생성, 외부 초대 가능)
//   - partner : 멤버 추가 가능 (단, 초청 ERP사 멤버만), 외부 초대/링크 생성 X
//   - guest   : 멤버 추가 X, 1회성 링크 생성 X (자기 방에서만 대화 가능)
async function getAccountType(userId) {
  try {
    const { rows } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [userId]
    )
    if (!rows.length) return 'unknown'
    const mt = Number(rows[0].member_type)
    if (mt === 0) return 'system'
    if (mt === 1) return 'erp'
    if (mt === 2) return 'partner'
    if (mt === 9) return 'guest'
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

// 권한 체크 헬퍼 — 외부 초대 가능 여부 (ERP만)
//   사양: ERP 회원만 외부 사용자 초대(파트너 이메일 / 1회성 링크) 발송 가능
//   v3 정책 테이블에는 반영 안 되는 정책 (외부 초대 자체는 별도 액션)이라 하드코딩 유지
async function canInviteExternal(userId) {
  return (await getAccountType(userId)) === 'erp'
}

// 권한 체크 헬퍼 — 멤버 추가 가능 여부
//   v2: ERP + 파트너 모두 가능 (하드코딩)
//   v3: 정책 테이블 기반으로 판정 — 그룹 초대(allow_group) 정책에 따라
//   파트너의 경우 추가 가능한 대상 범위는 호출부에서 추가 검증 필요 (초청 ERP사 멤버만)
async function canAddMember(userId) {
  const t = await getAccountType(userId)
  if (t === 'system' || t === 'unknown') return false
  // 정책 테이블 기준: 자기 그룹에서 어디로든 그룹 초대가 허용되면 가능
  //   ERP(1)→ANY: allow_group=TRUE 인 정책이 하나라도 있으면 멤버 추가 권한 있음
  const fromType = t === 'erp' ? 1 : t === 'partner' ? 2 : 9
  for (const toType of [1, 2, 9]) {
    if (getPolicy(fromType, toType).allow_group) return true
  }
  return false
}

// [v3 2026-04-28] 자기 권한 매트릭스 — 정책 테이블 기반
//   클라이언트에 발송할 권한 객체. 캐시된 group_access_policies 를 재가공.
//   반환: { canStartDirect: {1:true,2:true,9:false}, ... }
//   사용: 로그인 응답, /api/auth/cookie 응답에 포함하여 클라이언트가 UI 분기에 사용
function getPermissions(memberType) {
  const fromType = Number(memberType) || 1
  const targets = [1, 2, 9]
  // 자기→대상별 정책
  const matrix = {
    direct: {},   // 1:1 채팅 시작 가능?
    group:  {},   // 그룹 초대 가능?
    note:   {},   // 쪽지 발송 가능?
    record: {},   // 영상통화 녹취 가능?
  }
  for (const to of targets) {
    const p = getPolicy(fromType, to)
    matrix.direct[to] = p.allow_direct === true
    matrix.group[to]  = p.allow_group  === true
    matrix.note[to]   = p.allow_note   === true
    matrix.record[to] = p.allow_record === true
  }
  // 종합 권한 (어느 한 대상에라도 가능하면 true)
  const anyOf = (m) => Object.values(m).some(v => v === true)
  return {
    matrix,
    canStartDirect:    anyOf(matrix.direct),  // 새 1:1 대화 시작 (어딘가는 가능)
    canCreateGroup:    anyOf(matrix.group),   // 그룹 만들기 가능
    canAddMember:      anyOf(matrix.group),   // 멤버 추가 가능 (그룹과 동일 정책)
    canSendNote:       anyOf(matrix.note),    // 쪽지 발송 가능
    canRecord:         anyOf(matrix.record),  // 영상통화 녹취 가능
    canInviteExternal: fromType === 1,        // 외부 초대 (ERP 만, 정책 외)
  }
}

// [v3 2026-04-28] member_type 값을 accountType 문자열로 변환 (응답 응답용)
//   클라이언트가 isGuest / isPartner 분기를 위해 사용
function memberTypeToAccountType(memberType) {
  const n = Number(memberType)
  if (n === 0) return 'system'
  if (n === 1) return 'erp'
  if (n === 2) return 'partner'
  if (n === 9) return 'guest'
  return 'unknown'
}

// ── auth 미들웨어 (JWT 검증 + DB 사용자 존재 확인) ──────────────
// 토큰이 유효해도 DB에 해당 user가 없으면 401 반환 → 재로그인 유도
// 성능: 자주 호출되므로 메모리 캐시(30초 TTL)로 DB 조회 최소화
const _authCache = new Map() // { userId: { ts, valid } }
const AUTH_CACHE_TTL = 30 * 1000 // 30초

async function checkUserExists(userId) {
  const now = Date.now()
  const cached = _authCache.get(userId)
  if (cached && now - cached.ts < AUTH_CACHE_TTL) return cached.valid

  try {
    const { rows } = await query(
      `SELECT 1 FROM users WHERE id=$1 AND is_active=TRUE LIMIT 1`, [userId]
    )
    const valid = rows.length > 0
    _authCache.set(userId, { ts: now, valid })
    // 만료된 캐시 주기적 정리 (100개 초과 시)
    if (_authCache.size > 100) {
      for (const [k, v] of _authCache) {
        if (now - v.ts > AUTH_CACHE_TTL) _authCache.delete(k)
      }
    }
    return valid
  } catch {
    return true // DB 오류 시 통과 (서비스 중단 방지)
  }
}

function auth(req, res, next) {
  // [FIX 2026-04-29] 쿠키 fallback 추가 — Authorization 헤더 + at_session 쿠키 모두 지원
  //   기존: Authorization 헤더만 검사 → <img src="/api/users/X/avatar?t=...">는 헤더 못 보내 401
  //   → 프로필 사진 WS 동기화(USER_PROFILE_UPDATED, avatarUrl=URL 형태) 시 모두 깨짐
  //   수정: 헤더 없으면 at_session httpOnly 쿠키에서 토큰 추출 (이미 모든 로그인 응답에 발급됨)
  let token = req.headers.authorization?.split(' ')[1];
  if (!token) token = parseCookieToken(req.headers.cookie || '');
  if (!token) return res.status(401).json({ error: '인증 필요' });
  let decoded
  try { decoded = jwt.verify(token, JWT_SECRET) }
  catch { return res.status(401).json({ error: '토큰 만료' }) }

  // DB 사용자 존재 확인 (비동기)
  checkUserExists(decoded.id).then(exists => {
    if (!exists) {
      log.warn(`[auth] 존재하지 않는 사용자 접근 차단: ${decoded.id}`)
      return res.status(401).json({ error: '사용자를 찾을 수 없습니다. 다시 로그인해주세요.' })
    }
    req.user = decoded
    next()
  }).catch(() => {
    // checkUserExists 예외 시 그냥 통과
    req.user = decoded
    next()
  })
}

// ══════════════════════════════════════════════════════════════
//  REST API
// ══════════════════════════════════════════════════════════════

// GET /api/tenants/public — 회원가입용 공개 테넌트 목록 ('시스템' 제외)
app.get('/api/tenants/public', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, tenant_id, tenant_name, member_type, tenant_type FROM tenants
       WHERE is_active = TRUE AND tenant_name != '시스템' ORDER BY tenant_name ASC`
    );
    res.json(rows);
  } catch (e) { log.error('[tenants/public]', e); res.status(500).json({ error:'서버 오류' }); }
});

// GET /api/tenants/check?name={회사명} — 회사/조직명 중복 확인 (가입 전 사전 검사)
// 응답: { available: true }  → 사용 가능 (미등록 신규)
//       { available: false, reason: 'erp' }     → ERP 회원사 (일반회원 가입 불가)
//       { available: false, reason: 'duplicate' } → 이미 등록된 일반회원 회사
app.get('/api/tenants/check', async (req, res) => {
  const name = (req.query.name || '').trim()
  if (!name) return res.status(400).json({ error: '회사명을 입력하세요' })
  try {
    const { rows } = await query(
      `SELECT member_type FROM tenants WHERE tenant_name = $1 AND is_active = TRUE LIMIT 1`,
      [name]
    )
    if (!rows.length) return res.json({ available: true })
    if (rows[0].member_type === 1)
      return res.json({ available: false, reason: 'erp',
        message: 'ERP 연동 회원사입니다. ERP 계정으로 로그인하세요.' })
    if (rows[0].member_type === 9)
      return res.json({ available: true })  // 비회원 테넌트는 중복 허용
    return res.json({ available: false, reason: 'duplicate',
      message: `이미 등록된 회사/조직명입니다. "${name}" 소속 담당자에게 초대를 요청하거나 관리자에게 문의하세요.` })
  } catch (e) { log.error('[tenants/check]', e); res.status(500).json({ error: '서버 오류' }) }
});

// ── [v3 2026-04-28] 일반회원 가입 신청 폐지 ──────────────────────
// member_applications 테이블 제거됨. 외부 사용자는 /api/external-invite 로만 가입.
// 호환성 유지를 위해 4개 엔드포인트는 410 Gone 응답으로 유지.
//   - 클라이언트가 v2 캐시로 호출해도 안전하게 처리
//   - 관리자 화면 polling 시 에러 로그 누적 방지

app.post('/api/applications', (req, res) => {
  res.status(410).json({
    error: '자가가입은 더 이상 지원되지 않습니다. 회원사 직원에게 초대를 요청하세요.',
    code: 'SELF_REGISTRATION_DISABLED',
  })
})

app.get('/api/admin/applications', adminAuth, (req, res) => {
  // [v3] 빈 결과 반환 — 더 이상 신청 데이터 없음
  res.json({
    applications: [],
    total:    0,
    pending:  0,
    approved: 0,
    rejected: 0,
    page:  Number(req.query.page  || 1),
    limit: Number(req.query.limit || 20),
  })
})

app.put('/api/admin/applications/:id/approve', adminAuth, (req, res) => {
  res.status(410).json({
    error: '일반회원 가입 신청 승인은 더 이상 지원되지 않습니다.',
    code: 'APPLICATIONS_DISABLED',
  })
})

app.put('/api/admin/applications/:id/reject', adminAuth, (req, res) => {
  res.status(410).json({
    error: '일반회원 가입 신청 반려는 더 이상 지원되지 않습니다.',
    code: 'APPLICATIONS_DISABLED',
  })
})


// POST /api/register
// [v3 2026-04-28] 자가가입 차단 — 모든 외부 사용자는 ERP 직원 초대로만 가입
//   파트너: /api/external-invite (이메일 + 비밀번호) → /api/external-invite/:token/join
//   1회성:  /api/external-invite (guest 링크) → /api/external-invite/:token/join (비밀번호 X)
//   ERP 직원: 관리자가 /admin/users 통해 등록 (또는 ERP 동기화 자동)
//
// 기존 v2 'normal' / 'general' / 'guest' 케이스는 모두 폐지됨.
// 호환성을 위해 엔드포인트 자체는 유지하되 410 응답 (Gone).
app.post('/api/register', async (req, res) => {
  return res.status(410).json({
    error: '자가가입은 더 이상 지원되지 않습니다. 회원사 직원에게 초대를 요청하세요.',
    code: 'SELF_REGISTRATION_DISABLED',
    hint: '파트너 가입은 회원사 직원이 발송한 초대 이메일을 통해 진행됩니다.',
  })
})

// [v3 호환성 보존] 구 register 로직 — 운영 중 호환 필요 시 주석 해제하여 복원
// 기존 코드는 git history 또는 archive 파일 (server_v2_register.js) 참조

// POST /api/logout — httpOnly 쿠키 삭제
app.post('/api/logout', (req, res) => {
  res.clearCookie('at_session', { path: '/' })
  res.json({ ok: true })
})

// GET /api/auth/cookie — at_session 쿠키로 JWT + 사용자 정보 복원
// SSO 로그인 후 클라이언트가 localStorage에 token이 없을 때 쿠키로 복원하기 위해 사용
app.get('/api/auth/cookie', async (req, res) => {
  const cookieHeader = req.headers.cookie || ''
  const cookieToken = parseCookieToken(cookieHeader)
  if (!cookieToken) return res.status(401).json({ error: '쿠키 없음' })
  try {
    const decoded = jwt.verify(cookieToken, JWT_SECRET)
    const { rows } = await query(
      `SELECT u.id, u.username, u.email, u.is_active, u.is_locked, u.is_approved,
              u.avatar_base64, u.alias_seq, u.is_primary, u.is_admin, u.last_login_at,
              t.id AS tenant_id, t.tenant_name, t.member_type, t.tenant_type
         FROM users u JOIN tenants t ON t.id = u.tenant_id
        WHERE u.id = $1 AND u.is_active = TRUE LIMIT 1`, [decoded.id]
    )
    if (!rows.length) return res.status(401).json({ error: '사용자 없음' })
    const user = rows[0]
    const aliasSeq   = user.alias_seq  || 0
    const memberType = user.member_type || 1
    const dispName   = userDisplayName(user.username, aliasSeq)
    const newToken   = jwt.sign(
      { id: user.id, username: user.username, displayName: dispName,
        email: user.email,
        tenantId: user.tenant_id, tenantName: user.tenant_name,
        isAdmin: user.is_admin || false, aliasSeq, memberType,
        isPrimary: user.is_primary === true, prevLoginAt: user.last_login_at },
      JWT_SECRET, { expiresIn: '24h' }
    )
    log.info(`[auth/cookie] 쿠키 복원 성공: userId=${user.id}`)
    res.json({
      token: newToken,
      user: { id: user.id, username: user.username, displayName: dispName,
        email: user.email, avatarUrl: user.avatar_base64 || null,
        tenantId: user.tenant_id, tenantName: user.tenant_name,
        isAdmin: user.is_admin || false,
        isExternalVisible: user.is_external_visible !== false,
        aliasSeq, memberType,
        accountType: memberTypeToAccountType(memberType),  // [v3] 'erp'|'partner'|'guest'
        permissions: getPermissions(memberType),           // [v3] 정책 테이블 기반 권한 매트릭스
        isPrimary: user.is_primary === true }
    })
  } catch (e) {
    log.warn(`[auth/cookie] 쿠키 복원 실패: ${e.message}`)
    res.status(401).json({ error: '쿠키 만료 또는 유효하지 않음' })
  }
})

// POST /api/login
app.post('/api/login', async (req, res) => {
  // [FIX 2026-04-30 v24] 이메일 대소문자 무시
  const email = normalizeEmail(req.body.email);
  const { password } = req.body;
  if (!email || !password) return res.status(400).json({ error:'이메일과 비밀번호를 입력하세요' });
  try {
    const { rows } = await query(
      `SELECT u.id, u.username, u.email, u.password, u.is_active, u.is_locked, u.login_fail_count,
              u.avatar_base64, u.alias_seq, u.is_primary,
              t.id AS tenant_id, t.tenant_name, t.member_type, t.tenant_type,
              (t.tenant_type = 1) AS is_erp_member
       FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.email = $1`, [email]
    );
    const user = rows[0];
    if (!user) return res.status(401).json({ error:'이메일 또는 비밀번호가 올바르지 않습니다' });
    // 로그인 가능 조건: is_active=true AND is_locked=false AND is_approved=true
    if (user.is_active === false) return res.status(403).json({ error: '비활성화된 계정입니다. 관리자 승인 후 로그인 가능합니다.' });
    // [Fix] 잠금 후 30분 경과 시 자동 해제
    if (user.is_locked) {
      const lockedSince = user.last_login_at ? new Date(user.last_login_at) : null
      const AUTO_UNLOCK_MINS = 30
      const elapsed = lockedSince ? (Date.now() - lockedSince.getTime()) / 60000 : 0
      if (lockedSince && elapsed >= AUTO_UNLOCK_MINS) {
        await query(`UPDATE users SET is_locked=FALSE, login_fail_count=0 WHERE id=$1`, [user.id])
        user.is_locked = false
        user.login_fail_count = 0
        log.info(`[login] 자동 잠금 해제 userId=${user.id} (${Math.floor(elapsed)}분 경과)`)
      } else {
        const waitMins = lockedSince ? Math.ceil(AUTO_UNLOCK_MINS - elapsed) : AUTO_UNLOCK_MINS
        return res.status(403).json({
          error: `비밀번호 오류 횟수 초과로 잠긴 계정입니다. ${waitMins}분 후 자동 해제되거나 관리자에게 문의하세요.`,
          autoUnlockMins: waitMins,
        })
      }
    };
    if (user.is_approved === false) return res.status(403).json({ error: '가입 승인 대기 중입니다. 관리자 승인 후 로그인 가능합니다.' });

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) {
      const newFail = user.login_fail_count + 1;
      const locked  = newFail >= MAX_FAIL;
      await query(`UPDATE users SET login_fail_count=$1, is_locked=$2 WHERE id=$3`, [newFail, locked, user.id]);
      const remain = MAX_FAIL - newFail;
      return res.status(401).json({
        error: locked
          ? `로그인 ${MAX_FAIL}회 실패로 계정이 잠겼습니다. 관리자에게 문의하세요.`
          : `비밀번호가 올바르지 않습니다. (${remain > 0 ? remain : 0}회 남음)`
      });
    }

    // [FIX 배지] 이전 last_login_at 보존 → WS missed_notifications에서 사용
    const { rows: prevRows } = await query(
      `SELECT last_login_at FROM users WHERE id=$1`, [user.id]
    ).catch(() => ({ rows: [] }))
    const prevLoginAt = prevRows[0]?.last_login_at || null
    // [FIX 배지] prev_login_at에 이전 로그인 시각 보존 → 로그아웃 중 메시지 정확한 기준
    await query(
      `UPDATE users SET login_fail_count=0, prev_login_at=last_login_at, last_login_at=NOW() WHERE id=$1`,
      [user.id]
    ).catch(() =>
      // prev_login_at 컬럼이 없으면 기존 방식으로 fallback
      query(`UPDATE users SET login_fail_count=0, last_login_at=NOW() WHERE id=$1`, [user.id])
    );
    const aliasSeq   = user.alias_seq   || 0;
    const memberType = user.member_type || 1;
    const dispName   = userDisplayName(user.username, aliasSeq);
    const isPrimary = user.is_primary === true
    const token = jwt.sign(
      { id:user.id, username:user.username, displayName:dispName,
        email:user.email,
        tenantId:user.tenant_id, tenantName:user.tenant_name,
        isAdmin:user.is_admin||false, aliasSeq, memberType, isPrimary,
        prevLoginAt },
      JWT_SECRET, { expiresIn:'24h' }
    );
    // [FIX] httpOnly Secure 쿠키로 토큰 전달 — XSS 방어 (localStorage 병행 지원)
    const isHttps = (process.env.NODE_ENV === 'production') ||
                    (process.env.HTTPS === 'true')
    res.cookie('at_session', token, {
      httpOnly: true,
      secure:   isHttps,
      sameSite: 'Lax',
      maxAge:   24 * 60 * 60 * 1000,  // 24h
      path:     '/',
    })
    res.json({ token, user:{ id:user.id, username:user.username, displayName:dispName,
      email:user.email, avatarUrl:user.avatar_base64||null,
      tenantId:user.tenant_id, tenantName:user.tenant_name, isAdmin:user.is_admin||false,
      isExternalVisible: user.is_external_visible !== false,
      isErpMember: user.is_erp_member === true || user.tenant_type === 1,
      aliasSeq, memberType,
      accountType: memberTypeToAccountType(memberType),  // [v3] 'erp'|'partner'|'guest'
      permissions: getPermissions(memberType),           // [v3] 정책 테이블 기반 권한 매트릭스
      isPrimary } });
  } catch (e) { log.error('[login]', e); res.status(500).json({ error:'서버 오류' }); }
});

// ════════════════════════════════════════════════════════════
// POST /api/sso/login — ERP SSO 자동 로그인
// 흐름:
//   1. ERP 가 tmp_token 발급 → login_launcher.html?token=xxx
//   2. 브라우저 → POST /api/sso/login { token }
//   3. ERP DB(kfiamdb): tmp_token → emp_id → email + to_decrypts(pw)
//   4. talk users 조회 → bcrypt.compare → JWT 발급
// 보안:
//   - tmp_token 1회용: 조회 즉시 DELETE
//   - 만료 시간 5분 체크
//   - rate limit: authLimiter 적용
// ════════════════════════════════════════════════════════════
app.use('/api/sso/login', authLimiter)
app.post('/api/sso/login', async (req, res) => {
  const { token } = req.body
  if (!token) return res.status(400).json({ error: 'token이 필요합니다' })
  if (!erpSsoPool) return res.status(503).json({ error: 'ERP DB 미설정 — SSO 사용 불가' })

  let erpClient
  try {
    erpClient = await erpSsoPool.connect()

    // 1. tmp_token 조회 (1회용 삭제)
    const { rows: tokenRows } = await erpClient.query(
      `SELECT token_person_id, token_date FROM tmp_token WHERE token_value = $1 LIMIT 1`,
      [token]
    )
    if (!tokenRows.length) {
      log.warn('[sso] 유효하지 않은 토큰:', token.substring(0, 12) + '...')
      return res.status(401).json({ error: '유효하지 않은 SSO 토큰입니다' })
    }

    // 만료 체크 5분
    const tokenAge = (Date.now() - new Date(tokenRows[0].token_date).getTime()) / 1000
    await erpClient.query('DELETE FROM tmp_token WHERE token_value = $1', [token])
    if (tokenAge > 300) {
      log.warn(`[sso] 토큰 만료: ${Math.floor(tokenAge)}초 경과`)
      return res.status(401).json({ error: 'SSO 토큰이 만료되었습니다. 다시 로그인해 주세요.' })
    }

    const empId = tokenRows[0].token_person_id

    // 2. ERP 사용자 정보 전체 조회 (email + PW + 이름 + 회사)
    const { rows: erpRows } = await erpClient.query(
      `SELECT LOWER(TRIM(email_addr)) AS email,
              public.to_decrypts(pw)  AS plain_pw,
              emp_nm                  AS emp_nm,
              company_domain          AS company_domain,
              company_nm              AS company_nm,
              COALESCE(retire_yn,'N') AS retire_yn
         FROM public.getasseterpuser()
        WHERE emp_id = $1 LIMIT 1`,
      [empId]
    )
    if (!erpRows.length || !erpRows[0].email || !erpRows[0].plain_pw) {
      log.warn(`[sso] ERP 사용자 정보 없음: empId=${empId}`)
      return res.status(401).json({ error: 'ERP 사용자 정보를 찾을 수 없습니다' })
    }
    const { email: rawEmail, plain_pw, emp_nm, company_domain, company_nm, retire_yn } = erpRows[0]
    // [FIX 2026-04-30 v24] ERP 에서 받은 이메일도 lowercase 정규화 — 대소문자 변형으로 인한 중복 INSERT 방지
    const email = normalizeEmail(rawEmail)
    const isRetired = retire_yn.trim().toUpperCase() === 'Y'
    const tenantKey = (company_domain || '').trim().toUpperCase()

    // ── [SSO 자동 동기화] ERP → users/tenants INSERT/UPDATE ──────────────
    // erp-sync 배치 주기를 기다리지 않고 로그인 시점에 즉시 반영
    let autoSyncUserId = null
    try {
      const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_ROUNDS || '10')

      // 2-1. tenants UPSERT (회사 정보)
      if (tenantKey) {
        const { rows: nameCheck } = await query(
          `SELECT tenant_id FROM tenants WHERE tenant_name=$1 AND tenant_id!=$2 LIMIT 1`,
          [company_nm, tenantKey]
        )
        const safeName = nameCheck.length > 0 ? `${company_nm} (${tenantKey})` : company_nm
        await query(
          `INSERT INTO tenants (tenant_id, tenant_name, is_active, tenant_type)
           VALUES ($1, $2, true, 1)
           ON CONFLICT (tenant_id) DO UPDATE
             SET tenant_name=EXCLUDED.tenant_name, is_active=true, tenant_type=1`,
          [tenantKey, safeName]
        )
      }

      // 2-2. tenant UUID 조회
      const { rows: tRows } = await query(
        `SELECT id FROM tenants WHERE tenant_id=$1 LIMIT 1`, [tenantKey]
      )
      const tenantUUID = tRows[0]?.id || null

      // 2-3. users 조회 — [FIX 2026-04-30 v25] erp_emp_id 우선 매칭, 없으면 이메일 폴백
      let exUser = null
      {
        const { rows } = await query(
          `SELECT u.id, u.username, u.email, u.password, u.is_active, u.tenant_id, u.erp_emp_id
             FROM users u WHERE u.erp_emp_id=$1 LIMIT 1`, [String(empId)]
        )
        exUser = rows[0] || null
      }
      if (!exUser) {
        const { rows } = await query(
          `SELECT u.id, u.username, u.email, u.password, u.is_active, u.tenant_id, u.erp_emp_id
             FROM users u WHERE LOWER(u.email)=LOWER($1) LIMIT 1`, [email]
        )
        exUser = rows[0] || null
      }

      if (!exUser && tenantUUID) {
        // 신규 등록: erp-sync와 동일 로직
        // [FIX 2026-04-30 v25] erp_emp_id 컬럼 함께 저장 — 이후 동기화/SSO 매칭에서 1순위 키
        const pwHash = await bcrypt.hash(plain_pw, BCRYPT_ROUNDS)
        const { rows: inserted } = await query(
          `INSERT INTO users (tenant_id, username, email, password, is_active, is_locked,
                              is_approved, approved_at, alias_seq, erp_emp_id)
           VALUES ($1,$2,$3,$4,$5,false,true,NOW(),0,$6)
           ON CONFLICT (email) DO UPDATE SET
             tenant_id=EXCLUDED.tenant_id, username=EXCLUDED.username,
             password=EXCLUDED.password, is_active=EXCLUDED.is_active,
             erp_emp_id=EXCLUDED.erp_emp_id
           RETURNING id`,
          [tenantUUID, emp_nm || email, email, pwHash, !isRetired, String(empId)]
        )
        autoSyncUserId = inserted[0]?.id
        log.info(`[sso] 자동 등록: email=${email} empId=${empId} userId=${autoSyncUserId}`)
      } else if (exUser && tenantUUID) {
        // 기존 계정 업데이트: 이름/테넌트/비밀번호/활성 상태 갱신
        const updates = [], params = []
        let pi = 1
        if (exUser.username !== emp_nm && emp_nm) {
          updates.push(`username=$${pi++}`); params.push(emp_nm)
        }
        if (exUser.tenant_id !== tenantUUID) {
          updates.push(`tenant_id=$${pi++}`); params.push(tenantUUID)
        }
        if (exUser.is_active !== !isRetired) {
          updates.push(`is_active=$${pi++}`); params.push(!isRetired)
        }
        // PW 항상 ERP 최신 값으로 갱신 (SSO 로그인 시 동기화 보장)
        const same = await bcrypt.compare(plain_pw, exUser.password)
        if (!same) {
          const pwHash = await bcrypt.hash(plain_pw, BCRYPT_ROUNDS)
          updates.push(`password=$${pi++}`); params.push(pwHash)
        }
        // [FIX 2026-04-30 v25] 이메일 매칭으로 찾았는데 erp_emp_id 가 비어있으면 백필
        if (!exUser.erp_emp_id) {
          updates.push(`erp_emp_id=$${pi++}`); params.push(String(empId))
        }
        // [FIX 2026-04-30 v25] 이메일이 ERP 최신값과 다르면 갱신 (이메일 변경 추적)
        if (exUser.email !== email) {
          updates.push(`email=$${pi++}`); params.push(email)
        }
        if (updates.length > 0) {
          params.push(exUser.id)
          await query(`UPDATE users SET ${updates.join(',')} WHERE id=$${pi}`, params)
          log.info(`[sso] 자동 갱신: email=${email} 변경=${updates.join(',')}`)
        }
        autoSyncUserId = exUser.id
      }

      // 2-4. erp_users 매핑 갱신
      if (autoSyncUserId) {
        await query(
          `INSERT INTO erp_users (emp_no, company_id, company_domain, email_addr, emp_nm,
                                  company_nm, retire_yn, user_id, synced_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
           ON CONFLICT (emp_no) DO UPDATE SET
             email_addr=EXCLUDED.email_addr, emp_nm=EXCLUDED.emp_nm,
             retire_yn=EXCLUDED.retire_yn, user_id=EXCLUDED.user_id, synced_at=NOW()`,
          [String(empId), null, tenantKey, email, emp_nm, company_nm,
           isRetired ? 'Y' : 'N', autoSyncUserId]
        ).catch(e => log.warn(`[sso] erp_users 갱신 실패 (무시): ${e.message}`))
      }
    } catch (syncErr) {
      log.warn(`[sso] 자동 동기화 오류 (로그인은 계속): ${syncErr.message}`)
    }
    // ── 자동 동기화 끝 ───────────────────────────────────────────

    // ── [실시간 카운트] 신규/갱신 사용자 정보를 같은 테넌트 온라인 멤버에게 broadcast ──
    // 주소록·채팅 탭 카운트가 즉시 반영됨 (useMemo → mergeUsers 트리거)
    if (autoSyncUserId && tenantKey) {
      try {
        const { rows: broadcastUserRows } = await query(
          `SELECT u.id, u.username, u.email, u.avatar_base64,
                  u.alias_seq, t.member_type, t.id AS tenant_id, t.tenant_name,
                  (t.tenant_type=1) AS is_erp_member,
                  u.is_external_visible
             FROM users u JOIN tenants t ON t.id = u.tenant_id
            WHERE u.id = $1 LIMIT 1`, [autoSyncUserId]
        )
        if (broadcastUserRows.length) {
          const bu = broadcastUserRows[0]
          const userPayload = {
            type: 'user_updated',
            user: {
              id:          bu.id,
              username:    bu.username,
              displayName: userDisplayName(bu.username, bu.alias_seq || 0),
              email:       bu.email,
              avatarUrl:   bu.avatar_base64 || null,
              tenantId:    bu.tenant_id,
              tenantName:  bu.tenant_name,
              isErpMember: bu.is_erp_member === true,
              aliasSeq:    bu.alias_seq || 0,
              memberType:  bu.member_type || 1,
            }
          }
          // 같은 테넌트 온라인 멤버 전원에게 전송 (본인 제외)
          broadcastToTenant(bu.tenant_id, userPayload, autoSyncUserId)
          log.info(`[sso] user_updated broadcast (사내): userId=${autoSyncUserId} tenantId=${bu.tenant_id}`)

          // 타 테넌트 중 접근 권한 있는 온라인 멤버에게도 전송 (ERP 탭 실시간 반영)
          const buIsExternal = bu.is_external_visible === true
          await broadcastToEligibleTenants(
            bu.tenant_id, bu.member_type || 1, buIsExternal,
            userPayload, autoSyncUserId
          )
          log.info(`[sso] user_updated broadcast (ERP탭): userId=${autoSyncUserId} memberType=${bu.member_type}`)
        }
      } catch (bErr) {
        log.warn(`[sso] user_updated broadcast 실패 (무시): ${bErr.message}`)
      }
    }
    // ── broadcast 끝 ─────────────────────────────────────────────

    // 3. talk 계정 재조회 (자동 동기화 반영)
    const { rows } = await query(
      `SELECT u.id, u.username, u.email, u.password, u.is_active, u.is_locked,
              u.is_approved, u.avatar_base64, u.alias_seq, u.is_primary, u.is_admin,
              u.last_login_at,
              t.id AS tenant_id, t.tenant_name, t.member_type, t.tenant_type
         FROM users u JOIN tenants t ON t.id = u.tenant_id
        WHERE u.email = $1 LIMIT 1`, [email]
    )
    if (!rows.length)     return res.status(401).json({ error: 'assetTalk에 등록되지 않은 ERP 계정입니다' })
    const user = rows[0]
    if (!user.is_active)  return res.status(403).json({ error: '퇴직 처리된 계정입니다 (ERP retire_yn=Y)' })
    if (user.is_locked)   return res.status(403).json({ error: '잠긴 계정입니다. 관리자에게 문의하세요.' })
    if (!user.is_approved)return res.status(403).json({ error: '승인 대기 중인 계정입니다' })

    // 4. ERP 복호화 PW로 bcrypt 비교 (자동 동기화 후 항상 일치해야 함)
    const ok = await bcrypt.compare(plain_pw, user.password)
    if (!ok) {
      log.warn(`[sso] PW 불일치 (자동동기화 후에도 불일치 — 암호화 키 확인 필요): email=${email}`)
      return res.status(401).json({ error: 'ERP 비밀번호가 일치하지 않습니다. 관리자에게 문의하세요.' })
    }

    // 5. JWT 발급
    await query(
      `UPDATE users SET login_fail_count=0, prev_login_at=last_login_at, last_login_at=NOW() WHERE id=$1`,
      [user.id]
    ).catch(() => query(`UPDATE users SET login_fail_count=0, last_login_at=NOW() WHERE id=$1`, [user.id]))

    const aliasSeq   = user.alias_seq  || 0
    const memberType = user.member_type || 1
    const dispName   = userDisplayName(user.username, aliasSeq)
    const jwtToken   = jwt.sign(
      { id: user.id, username: user.username, displayName: dispName,
        email: user.email,
        tenantId: user.tenant_id, tenantName: user.tenant_name,
        isAdmin: user.is_admin || false, aliasSeq, memberType,
        isPrimary: user.is_primary === true, prevLoginAt: null },
      JWT_SECRET, { expiresIn: '24h' }
    )

    // 기존 쿠키 초기화 후 새 SSO 세션 발급
    res.clearCookie('at_session', { path: '/' })
    const isHttps = process.env.NODE_ENV === 'production' || process.env.HTTPS === 'true'
    res.cookie('at_session', jwtToken, {
      httpOnly: true, secure: isHttps, sameSite: 'Lax',
      maxAge: 24 * 60 * 60 * 1000, path: '/',
    })

    log.info(`[sso] 로그인 성공: email=${email} userId=${user.id}`)
    res.json({
      token: jwtToken,
      user: { id: user.id, username: user.username, displayName: dispName,
        email: user.email, avatarUrl: user.avatar_base64 || null,
        tenantId: user.tenant_id, tenantName: user.tenant_name,
        isAdmin: user.is_admin || false,
        isExternalVisible: user.is_external_visible !== false,
        isErpMember: true, aliasSeq, memberType,
        accountType: memberTypeToAccountType(memberType),  // [v3] 'erp'|'partner'|'guest'
        permissions: getPermissions(memberType),           // [v3] 정책 테이블 기반 권한 매트릭스
        isPrimary: user.is_primary === true }
    })
  } catch (e) {
    log.error('[sso]', e)
    res.status(500).json({ error: '서버 오류가 발생했습니다' })
  } finally {
    erpClient?.release()
  }
})

// POST /api/find-id — 아이디 찾기
// 이메일 입력 → 해당 계정의 아이디(username) + 이메일 + 소속 + 가입일을 이메일로 발송
// 보안: 계정 유무 무관하게 동일 응답 (account enumeration 방지)
app.post('/api/find-id', async (req, res) => {
  // [FIX 2026-04-30 v24] 이메일 대소문자 무시
  const email = normalizeEmail(req.body.email);
  if (!email) return res.status(400).json({ error:'이메일을 입력하세요' });
  try {
    const { rows } = await query(
      `SELECT u.username, u.email, u.created_at, t.tenant_name
         FROM users u
         LEFT JOIN tenants t ON t.id = u.tenant_id
        WHERE u.email = $1 AND u.is_active = TRUE
        LIMIT 1`,
      [email]
    );
    // 계정 없어도 동일 성공 응답 (account enumeration 방지)
    if (!rows.length) {
      return res.json({ message: '입력하신 이메일로 아이디 안내 메일을 발송했습니다.' });
    }
    const u = rows[0];
    const joinDate = u.created_at
      ? new Date(u.created_at).toLocaleDateString('ko-KR', { year:'numeric', month:'long', day:'numeric' })
      : '알 수 없음';
    const orgName = u.tenant_name || '일반회원';

    if (mailer) {
      try {
        await sendMail({
          to: email,
          subject: '[assetTalk] 아이디 안내',
          html: ML.shell({
            subject: '아이디 안내',
            preheader: '요청하신 계정 정보를 안내드립니다.',
            body:
              ML.badge('계정 안내') +
              ML.title('아이디 안내') +
              ML.intro('요청하신 계정 정보를 안내드립니다.') +
              ML.table([
                ['아이디', `<strong>${u.username}</strong>`],
                ['이메일', email],
                ['소속',   orgName],
                ['가입일', joinDate],
              ]) +
              ML.button('로그인하기 →', ML.loginUrl()) +
              ML.callout('본인이 요청하지 않은 경우 이 이메일을 무시하세요.', 'info'),
          }),
        });
      } catch (mailErr) {
        log.error('[find-id:mail]', mailErr.message);
        return res.json({ message: '메일 발송 실패. 관리자에게 문의하세요.' });
      }
    }
    res.json({ message: '입력하신 이메일로 아이디 안내 메일을 발송했습니다.' });
  } catch (e) { log.error('[find-id]', e); res.status(500).json({ error:'서버 오류' }); }
});

// POST /api/find-pw — 비밀번호 찾기
// 처리 흐름:
//   1. 이메일로 계정 조회 (없으면 동일 응답 — 계정 존재 여부 노출 방지)
//   2. 8자리 임시 비밀번호 생성 후 bcrypt 해시 저장
//   3. MAIL_USER 설정 시 → 이메일로 임시 PW 발송 (화면 미표시 — 보안)
//      MAIL_USER 미설정 시 → 임시 PW를 응답 JSON에 포함 (개발/테스트용)
//   4. 로그인 실패 카운트 · 잠금 해제
app.post('/api/find-pw', async (req, res) => {
  // [FIX 2026-04-30 v24] 이메일 대소문자 무시
  const email = normalizeEmail(req.body.email);
  if (!email) return res.status(400).json({ error:'이메일을 입력하세요' });
  try {
    // [FIX 2026-04-29 v10] member_type 분기 추가
    //   - 미등록 이메일       → 등록되지 않은 이메일 오류 (사양 변경: 더 이상 동일 응답 X)
    //   - ERP 회원(mt=1)      → ERP 시스템 안내 메시지 (assetTalk에서 PW 재발급 X — ERP에서 관리)
    //   - 1회성 게스트(mt=9)  → 등록되지 않은 이메일 처리 (영구 계정이 아님)
    //   - 파트너(mt=2)        → 임시 PW 발급 + 메일 발송 (기존 흐름)
    //   - 시스템(mt=0)        → 등록되지 않은 이메일 처리 (봇 계정)
    const { rows } = await query(
      `SELECT u.id, u.username, t.member_type, t.tenant_name
         FROM users u
         LEFT JOIN tenants t ON t.id = u.tenant_id
        WHERE u.email=$1 LIMIT 1`, [email]  /* is_active 무관 — 비승인 계정도 허용 */
    );
    // 1) 미등록 이메일
    if (!rows.length) {
      return res.status(404).json({
        error: '등록되지 않은 이메일입니다.',
        code:  'email_not_found',
      });
    }
    const memberType = Number(rows[0].member_type)
    // 2) ERP 회원 — assetERP 시스템에서 비밀번호 관리, assetTalk에서는 변경 X
    if (memberType === 1) {
      return res.status(409).json({
        error:    'ERP 회원은 assetERP 시스템에 등록된 비밀번호를 준수하세요.\nassetERP 에서 비밀번호를 변경 후 다시 로그인하세요.',
        code:     'erp_member',
        username: rows[0].username,
      });
    }
    // 3) 시스템/1회성 — 비밀번호 재발급 대상 아님
    if (memberType === 0 || memberType === 9) {
      return res.status(404).json({
        error: '등록되지 않은 이메일입니다.',
        code:  'email_not_found',
      });
    }
    // 4) 파트너(mt=2) — 임시 비밀번호 발급
    // 임시 비밀번호: 영문 대문자 + 숫자 8자리
    const tempPw = crypto.randomBytes(4).toString('hex').toUpperCase();
    const hashed = await bcrypt.hash(tempPw, 10);
    await query(
      `UPDATE users SET password=$1, login_fail_count=0, is_locked=FALSE WHERE id=$2`,
      [hashed, rows[0].id]
    );
    log.debug(`🔑 임시 비밀번호 발급 [${email}]`);

    if (mailer) {
      // 이메일 발송 모드: 화면에 비밀번호 미노출
      try {
        await sendMail({
          to: email,
          subject: '[assetTalk] 임시 비밀번호 안내',
          html: ML.shell({
            subject: '임시 비밀번호 안내',
            accent:  'warn',
            preheader: '요청하신 임시 비밀번호를 안내드립니다.',
            body:
              ML.badge('임시 비밀번호') +
              ML.title('임시 비밀번호 안내') +
              ML.intro(`안녕하세요, <strong style="color:#0f172a;">${rows[0].username}</strong>님.<br>요청하신 임시 비밀번호를 아래와 같이 안내드립니다.`) +
              ML.table([
                ['아이디', rows[0].username],
                ['이메일', email],
              ]) +
              ML.pwBox('임시 비밀번호', tempPw) +
              ML.callout('⚠️ 로그인 후 <strong>반드시 비밀번호를 변경</strong>하세요. 임시 비밀번호는 보안상 즉시 변경이 필요합니다.', 'warn') +
              ML.button('로그인하기 →', ML.loginUrl()),
          }),
        });
      } catch (mailErr) {
        log.error('[find-pw:mail] 발송 실패:', mailErr.message, '| code:', mailErr.code, '| smtp:', mailErr.response);
        // 메일 발송 실패 시 tempPw 화면 표시로 폴백
        return res.json({ tempPw, message: '[메일오류] 임시 비밀번호를 직접 확인하세요.' });
      }
      res.json({ message: '임시 비밀번호를 이메일로 발송했습니다.' });
    } else {
      // 메일 미설정 개발 환경: 화면에 임시 PW 직접 표시 (기존 동작 유지)
      res.json({ tempPw, message: '[개발모드] 메일 설정 전 임시 표시' });
    }
  } catch (e) { log.error('[find-pw]', e); res.status(500).json({ error:'서버 오류' }); }
});

// ── 아바타 업로드 (Base64 → DB 직접 저장, 파일 불필요) ──────────
// GET /api/users/:userId/avatar — Base64 → 이미지 응답 (WS URL 참조용)
app.get('/api/users/:userId/avatar', auth, async (req, res) => {
  try {
    const { rows } = await query('SELECT avatar_base64 FROM users WHERE id=$1', [req.params.userId])
    if (!rows.length || !rows[0].avatar_base64) return res.status(404).end()
    const b64 = rows[0].avatar_base64
    // data:image/png;base64,xxxx 형태 파싱
    const match = b64.match(/^data:([^;]+);base64,(.+)$/)
    if (!match) return res.status(404).end()
    const buf = Buffer.from(match[2], 'base64')
    res.set('Content-Type', match[1])
    res.set('Cache-Control', 'public, max-age=31536000, immutable')
    res.send(buf)
  } catch (e) {
    res.status(500).end()
  }
})

// POST /api/users/me/avatar  (multipart: avatar)
const avatarMemUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg','image/png','image/gif','image/webp']
    if (allowed.includes(file.mimetype)) cb(null, true)
    else cb(new Error('JPG·PNG·GIF·WEBP 파일만 가능합니다'), false)
  }
})
app.post('/api/users/me/avatar', auth, avatarMemUpload.single('avatar'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '파일이 없습니다' })
  try {
    // Base64 Data URL 생성 후 DB에 직접 저장
    const base64 = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`
    await query('UPDATE users SET avatar_base64=$1 WHERE id=$2', [base64, req.user.id])
    // WS 브로드캐스트: base64 전체 대신 캐시버스팅 URL만 전송 (payload 최소화)
    const avatarTimestamp = Date.now()
    const avatarWsUrl = `/api/users/${req.user.id}/avatar?t=${avatarTimestamp}`
    const _avMsg = JSON.stringify({ type: 'user_profile_updated', userId: req.user.id, avatarUrl: avatarWsUrl })
    wss.clients.forEach(c => { if (c.readyState === WebSocket.OPEN) c.send(_avMsg) })
    res.json({ avatarUrl: base64, message: '프로필 사진이 변경되었습니다' })
  } catch(e) {
    log.error('[avatar]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// DELETE /api/users/me/avatar — 프로필 사진 초기화 (기본 아이콘으로)
app.delete('/api/users/me/avatar', auth, async (req, res) => {
  try {
    await query('UPDATE users SET avatar_base64=NULL WHERE id=$1', [req.user.id])
    // WS 브로드캐스트 — avatarUrl=null 전송으로 기본 아이콘으로 복귀
    const _avMsg = JSON.stringify({ type: 'user_profile_updated', userId: req.user.id, avatarUrl: null })
    wss.clients.forEach(c => { if (c.readyState === WebSocket.OPEN) c.send(_avMsg) })
    res.json({ avatarUrl: null, message: '프로필 사진이 초기화되었습니다' })
  } catch(e) {
    log.error('[avatar delete]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// PUT /api/users/me/profile  { username }
app.put('/api/users/me/profile', auth, async (req, res) => {
  const { username } = req.body
  if (!username?.trim()) return res.status(400).json({ error: '이름을 입력하세요' })
  try {
    await query('UPDATE users SET username=$1 WHERE id=$2', [username.trim(), req.user.id])
    // 모든 접속 유저에게 프로필 변경 알림
    const _nmMsg = JSON.stringify({ type: 'user_profile_updated', userId: req.user.id, username: username.trim() })
    wss.clients.forEach(c => { if (c.readyState === WebSocket.OPEN) c.send(_nmMsg) })
    res.json({ username: username.trim(), message: '프로필이 수정되었습니다' })
  } catch (e) {
    log.error('[profile]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// PUT /api/users/me/password
app.put('/api/users/me/password', auth, async (req, res) => {
  const { currentPw, newPw } = req.body;
  if (!currentPw || !newPw) return res.status(400).json({ error:'현재/새 비밀번호를 입력하세요' });
  if (newPw.length < 8) return res.status(400).json({ error:'새 비밀번호는 8자 이상이어야 합니다' });
  try {
    const { rows } = await query('SELECT password FROM users WHERE id=$1', [req.user.id]);
    if (!rows.length) return res.status(404).json({ error:'유저 없음' });
    if (!await bcrypt.compare(currentPw, rows[0].password))
      return res.status(400).json({ error:'현재 비밀번호가 틀렸습니다' });
    const hashed = await bcrypt.hash(newPw, 10);
    await query('UPDATE users SET password=$1 WHERE id=$2', [hashed, req.user.id]);
    res.json({ message:'비밀번호가 변경되었습니다' });
  } catch (e) { log.error('[change-pw]', e); res.status(500).json({ error:'서버 오류' }); }
});

// POST /api/users/me/withdrawal — 탈퇴 신청
// [v3 2026-04-28] 일반회원 체계 폐지로 단순화
//   ERP(1):     탈퇴 불가 (인사팀 통해서만)
//   파트너(2):  즉시 삭제 (관리자 승인 불필요 — 외부 사용자)
//   1회성(9):   즉시 삭제
app.post('/api/users/me/withdrawal', auth, async (req, res) => {
  const { password, reason = '' } = req.body
  if (!password) return res.status(400).json({ error: '비밀번호를 입력하세요' })
  try {
    const { rows } = await query(`SELECT u.password, t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1`, [req.user.id])
    if (!rows.length) return res.status(404).json({ error: '사용자 없음' })
    const mt = Number(rows[0].member_type)
    if (mt === 1)
      return res.status(403).json({ error: 'ERP 연동 계정은 탈퇴할 수 없습니다. 인사팀에 문의하세요.' })
    if (!await bcrypt.compare(password, rows[0].password))
      return res.status(400).json({ error: '비밀번호가 올바르지 않습니다' })

    // 파트너(2) / 1회성(9) — 모두 즉시 삭제
    await query('DELETE FROM users WHERE id=$1', [req.user.id])
    return res.json({ message: '탈퇴가 완료되었습니다', immediate: true })
  } catch(e) { log.error('[withdrawal]', e); res.status(500).json({ error: '서버 오류' }) }
})

// DELETE /api/admin/users/:id — 탈퇴 승인 (관리자)
app.delete('/api/admin/users/:id', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(`SELECT u.id, t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1`, [req.params.id])
    if (!rows.length) return res.status(404).json({ error: '사용자 없음' })
    if (Number(rows[0].member_type) === 1)
      return res.status(403).json({ error: 'ERP 연동 계정은 삭제할 수 없습니다' })
    await query('DELETE FROM users WHERE id=$1', [req.params.id])
    res.json({ message: '탈퇴 처리가 완료되었습니다' })
  } catch(e) { log.error('[admin/delete-user]', e); res.status(500).json({ error: '서버 오류' }) }
})

// PUT /api/admin/users/:id/withdrawal/reject — 탈퇴 반려 (관리자)
app.put('/api/admin/users/:id/withdrawal/reject', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE users SET withdrawal_requested_at=NULL, withdrawal_reason=NULL
       WHERE id=$1 RETURNING id`,
      [req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: '사용자 없음' })
    res.json({ message: '탈퇴 신청이 반려되었습니다' })
  } catch(e) { log.error('[withdrawal-reject]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/tenants (인증)
app.get('/api/tenants', auth, async (req, res) => {
  try {
    const { rows } = await query(`SELECT id, tenant_id, tenant_name FROM tenants ORDER BY tenant_name`);
    res.json(rows);
  } catch (e) { res.status(500).json({ error:'서버 오류' }); }
});

// GET /api/users
app.get('/api/users', auth, async (req, res) => {
  // [v3 2026-04-28] 1회성 게스트(member_type=9) 처리
  //   사양: 주소록·검색 불가, 단 자기 채팅방 멤버는 표시 가능해야 함
  //   → 빈 배열 대신 같은 방 멤버만 반환 (멤버 목록 "..." 표시 방지)
  if (Number(req.user.memberType) === 9) {
    try {
      const { rows: roomMates } = await query(
        `SELECT DISTINCT
           u.id, u.username, u.email, u.avatar_base64,
           (t.tenant_type=1) AS is_erp_member, u.alias_seq, t.member_type,
           t.id AS tenant_id, t.tenant_name
         FROM room_members rm1
         JOIN room_members rm2 ON rm2.room_id = rm1.room_id AND rm2.user_id != rm1.user_id
         JOIN users u ON u.id = rm2.user_id
         JOIN tenants t ON t.id = u.tenant_id
         WHERE rm1.user_id = $1
           AND u.is_active = TRUE
           AND t.is_active = TRUE`,
        [req.user.id]
      )
      return res.json(roomMates.map(r => ({
        id: r.id, username: r.username,
        displayName: userDisplayName(r.username, r.alias_seq||0),
        email: r.email, avatarUrl: r.avatar_base64||null,
        tenantId: r.tenant_id, tenantName: r.tenant_name,
        isErpMember: (r.is_erp_member===true),
        aliasSeq: r.alias_seq||0, memberType: r.member_type||1,
        accountType: memberTypeToAccountType(r.member_type||1),
      })))
    } catch (e) {
      log.warn('[users] 1회성 roommates 조회 실패:', e.message)
      return res.json([])
    }
  }

  // purpose: 'view'(전체조회) | 'direct'(1:1채팅) | 'group'(그룹초대) | 'note'(쪽지)
  // purpose 기준으로 group_access_policies 조건을 단독 적용
  const { scope = 'tenant', tenantIds, purpose = 'view' } = req.query;

  // purpose → allow 컬럼 매핑
  const _purposeAllowMap = { direct:'allow_direct', group:'allow_group', note:'allow_note' }
  const _allowCol = _purposeAllowMap[purpose] || null
  // SQL 정책 조건 — purpose별 단독 컬럼 or 기존 OR 방식
  const _buildPolicyCond = (paramIdx) => _allowCol
    ? `SELECT 1 FROM group_access_policies WHERE from_type=$${paramIdx} AND to_type=t.member_type AND ${_allowCol}=TRUE`
    : `SELECT 1 FROM group_access_policies WHERE from_type=$${paramIdx} AND to_type=t.member_type AND (allow_direct=TRUE OR allow_group=TRUE OR allow_note=TRUE)`

  try {
    // [FIX ①] 요청자의 member_type을 JWT가 아닌 DB에서 실시간 조회
    const { rows: myTypeRow } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [req.user.id]
    )
    const myMemberType = Number(myTypeRow[0]?.member_type ?? 1)

    // [v4 2026-06-24] 파트너 사용자 (member_type=2) 전용 처리
    //   변경: 초청 "테넌트 전체" → "실제 초대한 멤버(inviter_id)"만 조회 (엄격).
    //   변경: 같은 채팅방 멤버 OR 조건 제거 (초대자만 엄격 노출).
    //   ※ partner_invites 유니크 키가 (partner_id, inviter_id) 로 변경되어
    //     한 파트너의 여러 초대자가 모두 보존됨(다대다).
    if (myMemberType === 2) {
      // [v4 2026-06-24] 파트너 사용자 (member_type=2) — 초대한 멤버와 1:1 로 제한.
      //   초청 "테넌트 전체" 가 아니라 "실제 나를 초대한 멤버(inviter_id)" 만 조회.
      //   같은 채팅방 멤버 OR 조건 제거 (초대자만 엄격 노출).
      //   ※ partner_invites 유니크 키 (partner_id, inviter_id) — 여러 초대자 모두 보존(다대다).
      const sql = `
        SELECT DISTINCT
          u.id, u.username, u.email, u.avatar_base64,
          (t.tenant_type=1) AS is_erp_member, u.alias_seq, t.member_type,
          t.id AS tenant_id, t.tenant_name,
          -- [FIX 2026-06-24] 파트너 주소록에도 contact_status 포함(차단/관계). owner=$1
          (CASE
             WHEN EXISTS(SELECT 1 FROM user_blocks ub WHERE ub.blocker_id=$1 AND ub.blocked_id=u.id) THEN 'blocked_by_me'
             WHEN EXISTS(SELECT 1 FROM user_blocks ub WHERE ub.blocker_id=u.id AND ub.blocked_id=$1) THEN 'blocked_by_them'
             ELSE (
               SELECT CASE
                 WHEN MAX(CASE WHEN cr.status='accepted' THEN 1 ELSE 0 END)=1 THEN 'accepted'
                 WHEN MAX(CASE WHEN cr.status='pending' AND cr.from_user_id=$1 THEN 1 ELSE 0 END)=1 THEN 'pending_sent'
                 WHEN MAX(CASE WHEN cr.status='pending' AND cr.to_user_id=$1   THEN 1 ELSE 0 END)=1 THEN 'pending_received'
                 ELSE NULL END
               FROM contact_requests cr
               WHERE (cr.from_user_id=$1 AND cr.to_user_id=u.id)
                  OR (cr.from_user_id=u.id AND cr.to_user_id=$1)
             )
           END) AS contact_status
        FROM users u
        JOIN tenants t ON t.id = u.tenant_id
        WHERE u.id != $1
          AND u.is_approved = TRUE AND u.is_active = TRUE
          AND t.is_active = TRUE
          -- [FIX 2026-06-24] 초대 관계 노출을 견고하게: partner_invites(초대자) OR accepted contact_requests.
          --   join 시 둘 다 생성하지만, 한쪽 누락/경합 시에도 초대자가 주소록에서 사라지지 않게 OR 로 보강.
          AND (
            u.id IN (
              SELECT pi.inviter_id FROM partner_invites pi WHERE pi.partner_id = $1
            )
            OR EXISTS (
              SELECT 1 FROM contact_requests cr
               WHERE cr.status = 'accepted'
                 AND ((cr.from_user_id = $1 AND cr.to_user_id = u.id)
                   OR (cr.from_user_id = u.id AND cr.to_user_id = $1))
            )
          )
        ORDER BY u.username`
      const params = [req.user.id]
      const { rows } = await query(sql, params)
      return res.json(rows.map(r => ({
        id:r.id, username:r.username,
        displayName: userDisplayName(r.username, r.alias_seq||0),
        email:r.email, avatarUrl:r.avatar_base64||null,
        tenantId:r.tenant_id, tenantName:r.tenant_name,
        isErpMember:(r.is_erp_member===true),
        aliasSeq:r.alias_seq||0, memberType:r.member_type||1,
        accountType: memberTypeToAccountType(r.member_type||1),
        contactStatus: r.contact_status || null,
      })))
    }

    let sql, params;
    if (scope === 'global') {
      // [v3 2026-05-06] 외부 테넌트는 contact_requests 관계가 있어야 표시
      //   - 같은 테넌트: 자동 표시
      //   - 다른 테넌트: accepted 또는 pending 양방향 관계가 있는 경우만 표시
      // 3단계 접근권한: purpose별 권한매트릭스 + 테넌트 협업노출 + 사용자 협업노출
      // [v3 2026-04-28] 1회성(member_type=9) 사용자는 주소록/검색에서 완전 제외
      //   사양: 1회성은 초대받은 방에서만 활동, 주소록 검색 대상이 되지 않음
      const ids = tenantIds ? tenantIds.split(',') : null;
      // 응답에 포함할 contact_status 컬럼 SQL — 양방향 중 가장 의미있는 status 선택
      // (accepted가 있으면 accepted, 없으면 pending(in/out 구분), 없으면 rejected, 없으면 NULL)
      // [FIX 2026-06-23] blocked_by_me / blocked_by_them 포함
      //   user_blocks 테이블: blocker_id → blocked_id 단방향
      //   우선순위: 차단(내가) > 차단당함 > contact_requests 상태
      const CONTACT_STATUS_SQL = `(
        CASE
          -- [FIX 2026-06-24] 차단 판정을 집계 서브쿼리 밖 독립 EXISTS 로 분리.
          --   기존: contact_requests 매칭이 없으면(관계 없이 차단만) blocked_by_me 누락.
          --   주소록 차단 뱃지가 재조회 시 사라지던 버그.
          WHEN EXISTS(SELECT 1 FROM user_blocks ub WHERE ub.blocker_id=$1 AND ub.blocked_id=u.id)
            THEN 'blocked_by_me'
          WHEN EXISTS(SELECT 1 FROM user_blocks ub WHERE ub.blocker_id=u.id AND ub.blocked_id=$1)
            THEN 'blocked_by_them'
          ELSE (
            SELECT CASE
              WHEN MAX(CASE WHEN cr.status='accepted' THEN 1 ELSE 0 END) = 1 THEN 'accepted'
              WHEN MAX(CASE WHEN cr.status='pending' AND cr.from_user_id=$1 THEN 1 ELSE 0 END) = 1 THEN 'pending_sent'
              WHEN MAX(CASE WHEN cr.status='pending' AND cr.to_user_id=$1   THEN 1 ELSE 0 END) = 1 THEN 'pending_received'
              WHEN MAX(CASE WHEN cr.status='rejected' THEN 1 ELSE 0 END) = 1 THEN 'rejected'
              ELSE NULL
            END
            FROM contact_requests cr
           WHERE (cr.from_user_id=$1 AND cr.to_user_id=u.id)
              OR (cr.from_user_id=u.id AND cr.to_user_id=$1)
          )
        END
      )`
      // contact_requests 관계 ID (취소/수락 액션용)
      const CONTACT_REQ_ID_SQL = `(
        SELECT cr.id FROM contact_requests cr
         WHERE ((cr.from_user_id=$1 AND cr.to_user_id=u.id)
             OR (cr.from_user_id=u.id AND cr.to_user_id=$1))
           AND cr.status='pending'
         ORDER BY cr.created_at DESC LIMIT 1
      )`
      // [2026-06-12] 주소록 추가 시각 — 양방향 contact_requests 의 가장 최근 수락/요청 시각
      //   (주소록 '시간순' 정렬용 — 최근 추가가 위로)
      const CONTACT_ADDED_AT_SQL = `COALESCE(
        (SELECT MAX(COALESCE(cr.responded_at, cr.created_at))
          FROM contact_requests cr
         WHERE (cr.from_user_id=$1 AND cr.to_user_id=u.id)
            OR (cr.from_user_id=u.id AND cr.to_user_id=$1)),
        u.created_at
      )`

      if (ids && ids.length) {
        const pc = _buildPolicyCond(4)
        sql = `SELECT u.id, u.username, u.email, u.avatar_base64, (t.tenant_type=1) AS is_erp_member, u.alias_seq, t.member_type,
                      t.id AS tenant_id, t.tenant_name,
                      ${CONTACT_STATUS_SQL} AS contact_status,
                      ${CONTACT_REQ_ID_SQL} AS contact_request_id,
                      ${CONTACT_ADDED_AT_SQL} AS contact_added_at
               FROM users u JOIN tenants t ON t.id=u.tenant_id
               WHERE u.id!=$1 AND u.tenant_id=ANY($2::uuid[])
                 AND u.is_approved=TRUE AND u.is_active=TRUE
                 AND t.is_active=TRUE
                 AND t.member_type!=9
                 AND (
                   u.tenant_id=$3
                   OR (
                     u.is_external_visible=TRUE
                     AND EXISTS(${pc})
                     AND t.is_external_visible=TRUE
                     -- 외부 테넌트는 contact_requests 관계가 있어야 표시
                     -- [FIX 2026-06-24] 차단(user_blocks)만 있고 contact_requests 가 없는 경우도 포함
                     --   → 차단 사용자가 주소록에서 누락되어 차단 뱃지가 사라지던 버그
                     AND (
                       EXISTS (
                         SELECT 1 FROM contact_requests cr
                          WHERE ((cr.from_user_id=$1 AND cr.to_user_id=u.id)
                              OR (cr.from_user_id=u.id AND cr.to_user_id=$1))
                            AND cr.status IN ('accepted', 'pending', 'rejected')
                       )
                       OR EXISTS (
                         SELECT 1 FROM user_blocks ub
                          WHERE (ub.blocker_id=$1 AND ub.blocked_id=u.id)
                             OR (ub.blocker_id=u.id AND ub.blocked_id=$1)
                       )
                     )
                   )
                   -- [NEW 2026-06-24] 파트너(member_type=2)는 is_external_visible 무관하게
                   --   accepted 관계(=초대자)에게만 노출 → 주소록>협업 자동 추가.
                   OR (
                     t.member_type=2
                     AND EXISTS (
                       SELECT 1 FROM contact_requests cr
                        WHERE ((cr.from_user_id=$1 AND cr.to_user_id=u.id)
                            OR (cr.from_user_id=u.id AND cr.to_user_id=$1))
                          AND cr.status='accepted'
                     )
                   )
                 )
               ORDER BY u.username`;
        params = [req.user.id, ids, req.user.tenantId, myMemberType];
      } else {
        const pc = _buildPolicyCond(3)
        sql = `SELECT u.id, u.username, u.email, u.avatar_base64, (t.tenant_type=1) AS is_erp_member, u.alias_seq, t.member_type,
                      t.id AS tenant_id, t.tenant_name,
                      ${CONTACT_STATUS_SQL} AS contact_status,
                      ${CONTACT_REQ_ID_SQL} AS contact_request_id,
                      ${CONTACT_ADDED_AT_SQL} AS contact_added_at
               FROM users u JOIN tenants t ON t.id=u.tenant_id
               WHERE u.id!=$1
                 AND u.is_approved=TRUE AND u.is_active=TRUE
                 AND t.is_active=TRUE
                 AND t.member_type!=9
                 AND (
                   u.tenant_id=$2
                   OR (
                     u.is_external_visible=TRUE
                     AND EXISTS(${pc})
                     AND t.is_external_visible=TRUE
                     -- 외부 테넌트는 contact_requests 관계가 있어야 표시
                     -- [FIX 2026-06-24] 차단(user_blocks)만 있고 contact_requests 가 없는 경우도 포함
                     --   → 차단 사용자가 주소록에서 누락되어 차단 뱃지가 사라지던 버그
                     AND (
                       EXISTS (
                         SELECT 1 FROM contact_requests cr
                          WHERE ((cr.from_user_id=$1 AND cr.to_user_id=u.id)
                              OR (cr.from_user_id=u.id AND cr.to_user_id=$1))
                            AND cr.status IN ('accepted', 'pending', 'rejected')
                       )
                       OR EXISTS (
                         SELECT 1 FROM user_blocks ub
                          WHERE (ub.blocker_id=$1 AND ub.blocked_id=u.id)
                             OR (ub.blocker_id=u.id AND ub.blocked_id=$1)
                       )
                     )
                   )
                   -- [NEW 2026-06-24] 파트너(member_type=2)는 is_external_visible 무관하게
                   --   accepted 관계(=초대자)에게만 노출 → 주소록>협업 자동 추가.
                   OR (
                     t.member_type=2
                     AND EXISTS (
                       SELECT 1 FROM contact_requests cr
                        WHERE ((cr.from_user_id=$1 AND cr.to_user_id=u.id)
                            OR (cr.from_user_id=u.id AND cr.to_user_id=$1))
                          AND cr.status='accepted'
                     )
                   )
                 )
               ORDER BY u.username`;
        params = [req.user.id, req.user.tenantId, myMemberType];
      }
    } else if (scope === 'partner') {
      // 파트너 조회 (방식 B + 다중 테넌트 지원)
      // [v3 2026-04-28] member_type 하드코딩 9 → 2 (파트너의 v3 값)
      // partner_invites 테이블 기반: 같은 테넌트 직원이 초대한 파트너 전원
      sql = `SELECT
               u.id, u.username, u.email, u.avatar_base64,
               FALSE AS is_erp_member, u.alias_seq,
               t.member_type, t.id AS tenant_id, t.tenant_name,
               pi_row.inviter_id AS invited_by_id,
               inviter.username AS invited_by_name,
               -- [FIX 2026-06-24] 파트너 목록에도 contact_status 포함 (차단 뱃지 유실 방지).
               --   이 분기의 요청자(owner) 파라미터는 $2.
               (CASE
                  WHEN EXISTS(SELECT 1 FROM user_blocks ub WHERE ub.blocker_id=$2 AND ub.blocked_id=u.id)
                    THEN 'blocked_by_me'
                  WHEN EXISTS(SELECT 1 FROM user_blocks ub WHERE ub.blocker_id=u.id AND ub.blocked_id=$2)
                    THEN 'blocked_by_them'
                  ELSE (
                    SELECT CASE
                      WHEN MAX(CASE WHEN cr.status='accepted' THEN 1 ELSE 0 END)=1 THEN 'accepted'
                      WHEN MAX(CASE WHEN cr.status='pending' AND cr.from_user_id=$2 THEN 1 ELSE 0 END)=1 THEN 'pending_sent'
                      WHEN MAX(CASE WHEN cr.status='pending' AND cr.to_user_id=$2   THEN 1 ELSE 0 END)=1 THEN 'pending_received'
                      WHEN MAX(CASE WHEN cr.status='rejected' THEN 1 ELSE 0 END)=1 THEN 'rejected'
                      ELSE NULL END
                    FROM contact_requests cr
                    WHERE (cr.from_user_id=$2 AND cr.to_user_id=u.id)
                       OR (cr.from_user_id=u.id AND cr.to_user_id=$2)
                  )
                END) AS contact_status,
               COALESCE(
                 (SELECT MAX(COALESCE(cr.responded_at, cr.created_at))
                    FROM contact_requests cr
                   WHERE (cr.from_user_id=$2 AND cr.to_user_id=u.id)
                      OR (cr.from_user_id=u.id AND cr.to_user_id=$2)),
                 u.created_at
               ) AS contact_added_at
             FROM partner_invites pi_row
             JOIN users u        ON u.id  = pi_row.partner_id
             JOIN tenants t      ON t.id  = u.tenant_id
             JOIN users inviter  ON inviter.id = pi_row.inviter_id
             WHERE pi_row.tenant_id = $1
               AND u.is_active = TRUE
               AND t.is_active = TRUE
               AND t.member_type = 2     -- [v3] 진짜 파트너만 (1회성 제외)
               AND u.id != $2
             ORDER BY u.username`;
      params = [req.user.tenantId, req.user.id];
    } else {
      // 사내 조회: 비회원 제외 (purpose='group'일 때도 동일)
      sql = `SELECT u.id, u.username, u.email, u.avatar_base64, (t.tenant_type=1) AS is_erp_member, u.alias_seq, t.member_type,
               t.id AS tenant_id, t.tenant_name,
               COALESCE(
                 (SELECT MAX(COALESCE(cr.responded_at, cr.created_at))
                    FROM contact_requests cr
                   WHERE (cr.from_user_id=$2 AND cr.to_user_id=u.id)
                      OR (cr.from_user_id=u.id AND cr.to_user_id=$2)),
                 u.created_at
               ) AS contact_added_at
             FROM users u JOIN tenants t ON t.id=u.tenant_id
             WHERE u.tenant_id=$1 AND u.id!=$2
               AND u.is_active=TRUE
               AND t.is_active=TRUE
               AND t.member_type != 9
               AND (t.member_type = 1 OR u.is_approved = TRUE)
             ORDER BY u.username`;
      params = [req.user.tenantId, req.user.id];
    }
    const { rows } = await query(sql, params);

    // [v3 2026-04-28] 같은 채팅방 멤버는 항상 응답에 포함 (1회성 포함)
    //   사양: 1회성은 주소록에서 제외되지만, 같은 방 안에 있으면 멤버 목록 표시 필요
    //   이 보강이 없으면 클라이언트가 멤버 이름을 "..." 로 표시
    let extraRows = []
    try {
      const existingIds = new Set(rows.map(r => r.id))
      existingIds.add(req.user.id)  // 자기 자신 제외
      const { rows: roomMates } = await query(
        `SELECT DISTINCT
           u.id, u.username, u.email, u.avatar_base64,
           (t.tenant_type=1) AS is_erp_member, u.alias_seq, t.member_type,
           t.id AS tenant_id, t.tenant_name,
           NULL::uuid AS invited_by_id,
           NULL::text AS invited_by_name
         FROM room_members rm1
         JOIN room_members rm2 ON rm2.room_id = rm1.room_id AND rm2.user_id != rm1.user_id
         JOIN users u ON u.id = rm2.user_id
         JOIN tenants t ON t.id = u.tenant_id
         WHERE rm1.user_id = $1
           AND u.is_active = TRUE
           AND t.is_active = TRUE
           AND u.id != ALL($2::uuid[])`,
        [req.user.id, Array.from(existingIds)]
      )
      extraRows = roomMates
    } catch (e) {
      log.warn('[users] roommates union 실패:', e.message)
    }

    const allRows = [...rows, ...extraRows]
    res.json(allRows.map(r => {
      const sameTenant = r.tenant_id === req.user.tenantId
      // [v3 2026-05-06] contactStatus:
      //   같은 테넌트     → 'self_tenant' (자동 표시)
      //   accepted        → 'accepted'    (정상 표시)
      //   pending_sent    → 'pending_sent' (내가 초대, 수락 대기)
      //   pending_received → 'pending_received' (받은 초대, 수락/거절 대기)
      //   기타            → null (외부 매핑이 적용 안 된 경우 — 같은 방 멤버 등)
      const contactStatus = sameTenant ? 'self_tenant' : (r.contact_status || null)
      return ({
        id:r.id, username:r.username,
        displayName: userDisplayName(r.username, r.alias_seq||0),
        email:r.email, avatarUrl:r.avatar_base64||null,
        tenantId:r.tenant_id, tenantName:r.tenant_name,
        isErpMember:(r.is_erp_member===true),
        aliasSeq:r.alias_seq||0, memberType:r.member_type||1,
        accountType: memberTypeToAccountType(r.member_type||1),
        invitedByName: r.invited_by_name || null,
        invitedById:   r.invited_by_id   || null,
        contactStatus,                          // [v3 2026-05-06]
        contactRequestId: r.contact_request_id || null,
        contactAddedAt: r.contact_added_at || null,  // [2026-06-12] 주소록 추가 시각(시간순 정렬)
      })
    }));
  } catch (e) { log.error('[users]', e); res.status(500).json({ error:'서버 오류' }); }
});



// ─────────────────────────────────────────────────────────────
// LiveKit 화상채팅 토큰 발급
// npm install livekit-server-sdk  필요
// ─────────────────────────────────────────────────────────────

// POST /api/rooms/:roomId/livekit-token — 입장 토큰 발급
// GET /api/rooms/:roomId/can-record — 영상통화 녹취 권한 조회
// 요청자의 member_type → group_access_policies.allow_record 기준
app.get('/api/rooms/:roomId/can-record', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [req.user.id]
    )
    const myMemberType = Number(rows[0]?.member_type ?? 1)
    // 녹취는 발신자(녹취하는 사람) 그룹 기준 — self-to-self 정책 행 사용
    const policy = getPolicy(myMemberType, myMemberType)
    res.json({ canRecord: policy.allow_record === true })
  } catch (e) {
    log.error('[can-record]', e)
    res.status(500).json({ canRecord: false })
  }
})

app.post('/api/rooms/:roomId/livekit-token', auth, async (req, res) => {
  const { roomId } = req.params
  try {
    // 방 멤버 확인
    const { rows: member } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2',
      [roomId, req.user.id]
    )
    if (!member.length) return res.status(403).json({ error: '방 멤버가 아닙니다' })

    // [NEW 2026-06-25] 계정당 전체 1세션(통화/강의 무관) — 뺏기(B) 게이트.
    //   같은 계정의 다른 기기(또는 다른 방) 세션이 있으면 그 세션을 종료시키고 이번 입장을 우선한다.
    {
      const _uid       = String(req.user.id)
      const _deviceId  = String(req.body?.deviceId || req.headers['x-device-id'] || '') || null
      const _mode      = String(req.body?.mode || '') || null
      const _newRoom   = `talk-${roomId.replace(/-/g, '').slice(0, 12)}`
      const _prev      = activeMediaSessions.get(_uid)
      if (_prev && (_prev.deviceId !== _deviceId || _prev.roomId !== roomId)) {
        if (_prev.deviceId !== _deviceId) {
          sendToUserExceptDevice(_uid, _deviceId, {
            type:  'call_taken_over',
            roomId: _prev.roomId,
            mode:   _prev.mode || null,
          })
        }
        lkRemoveParticipant(_prev.roomName, _uid).catch(() => {})
        query(
          `UPDATE video_sessions SET status='ended', ended_at=NOW()
           WHERE user_id=$1 AND room_id=$2 AND status='active'`,
          [_uid, _prev.roomId]
        ).catch(() => {})
      }
      activeMediaSessions.set(_uid, {
        roomId, roomName: _newRoom, deviceId: _deviceId, mode: _mode, joinedAt: Date.now(),
      })
    }

    // [항목8] 재입장 시 '통화중' 오류 방지
    //   원인: WS 단절 → DB ended 갱신 지연 → 재입장 시 여전히 active 상태
    //   해결: ① 같은 방 stale 세션(30초 이상 비활성) 강제 종료
    //         ② 다른 방 세션도 5분 이상 stale이면 자동 정리 후 재입장 허용
    await query(
      `UPDATE video_sessions SET status='ended', ended_at=NOW()
       WHERE user_id=$1 AND room_id=$2 AND status='active'
         AND started_at < NOW() - INTERVAL '3 seconds'`,
      [req.user.id, roomId]
    ).catch(() => {})

    // 다른 방의 stale active 세션 자동 정리 (5분 이상 갱신 없음)
    await query(
      `UPDATE video_sessions SET status='ended', ended_at=NOW()
       WHERE user_id=$1 AND room_id!=$2 AND status='active'
         AND started_at < NOW() - INTERVAL '5 minutes'`,
      [req.user.id, roomId]
    ).catch(() => {})

    // 1인 1세션 제한: 다른 방에서 최근(5분 이내) 영상채팅 중이면 차단
    const { rows: activeSession } = await query(
      `SELECT room_id FROM video_sessions
       WHERE user_id=$1 AND status='active' AND room_id!=$2
         AND started_at > NOW() - INTERVAL '5 minutes'`,
      [req.user.id, roomId]
    )
    // [2026-06-21] '다른 방에서 강의 중' 차단 제거 — 동시 세션 허용(stale 세션이 새 강의를 막던 문제 해소)

    // 현재 방 세션 등록/갱신
    await query(
      `INSERT INTO video_sessions (user_id, room_id, status, started_at)
       VALUES ($1,$2,'active',NOW())
       ON CONFLICT (user_id, room_id) DO UPDATE SET status='active', started_at=NOW()`,
      [req.user.id, roomId]
    )

    const apiKey    = process.env.LIVEKIT_API_KEY    || 'talk_key'
    const apiSecret = process.env.LIVEKIT_API_SECRET || 'talk_secret_2026'
    const livekitHost = `http://${process.env.LIVEKIT_HOST || 'talk-livekit'}:${process.env.LIVEKIT_PORT || 7880}`

    // livekit-server-sdk 동적 로드
    let AccessToken
    try {
      const sdk = await import('livekit-server-sdk')
      AccessToken = sdk.AccessToken
    } catch {
      return res.status(500).json({ error: 'LiveKit SDK가 설치되지 않았습니다. npm install livekit-server-sdk' })
    }

    const displayName = cleanDisplayName(req.user.displayName, req.user.username)
    const roomName    = `talk-${roomId.replace(/-/g, '').slice(0, 12)}`

    const token = new AccessToken(apiKey, apiSecret, {
      identity: req.user.id,
      name:     displayName,
      ttl:      '4h',
    })
    token.addGrant({
      roomJoin:     true,
      room:         roomName,
      canPublish:   true,
      canSubscribe: true,
      canPublishData: true,
    })

    const jwt = await token.toJwt()

    // 녹취 권한 조회 — 요청자의 member_type 기반
    const { rows: myTypeRow } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [req.user.id]
    )
    const myMemberType = Number(myTypeRow[0]?.member_type ?? 1)
    // 녹취는 발신자 그룹 기준 — 자기 자신과의 정책(from=to=myMemberType)으로 판단
    const recPolicy = getPolicy(myMemberType, myMemberType)
    const canRecord = recPolicy.allow_record === true

    // [FIX 2026-06-21] LiveKit WS URL — 내부(443)/외부(50443) split-horizon 대응
    //   원인: 하드코딩 ':50443' 이 443 으로 접속한 내부 사용자에게도 전달돼
    //         내부망에서 닿지 않는 50443 으로 WS 연결 시도 → 즉시 닫힘
    //         → onDisconnected → hangup → "통화창 입장 후 자동 종료" 발생.
    //   해결: 포트를 고정하지 않고, 클라이언트가 실제로 접속한 Origin(프록시 헤더 우선)을
    //         그대로 따라가도록 산출. → 내부는 443, 외부는 50443 으로 각각 매칭.
    //   주의: ① 앞단 nginx 가 원본 포트를 보존해야 함 →
    //            proxy_set_header X-Forwarded-Host $http_host;  (※ $host 아님)
    //         ② 443·50443 두 server 블록 모두 /livekit → talk-livekit:7880 프록시 필요.
    //         ③ .env 의 LIVEKIT_WS_URL 은 비워둘 것(값이 있으면 그 값이 우선).
    const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
    const wsScheme = (fwdProto || req.protocol) === 'http' ? 'ws' : 'wss'
    const wsHost   = req.headers['x-forwarded-host'] || req.headers.host || 'talk.k-fs.co.kr'
    const wsUrl    = process.env.LIVEKIT_WS_URL || `${wsScheme}://${wsHost}/livekit`

    res.json({
      token:    jwt,
      roomName,
      wsUrl,
      canRecord,          // 클라이언트 VideoCallModal에서 녹취 탭 활성화 여부 판단
    })
  } catch (e) {
    log.error('[livekit-token]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// ══════════════════════════════════════════════════════════════════════
// [REWORK 2026-06-21] 서버 녹취 (LiveKit Egress) — 통화방 전체 음성 녹음(room-composite)
//   ★ 개별/특정 참가자 녹음(X). 그룹통화 전체 음성을 "하나의 파일"로 믹스 녹음.
//     누가 시작하든(자기 마이크 off 여도) 방 전체 음성이 한 파일에 담김.
//   POST /api/rooms/:roomId/recording/start  → 방 전체 녹음 시작(이미 중이면 그대로 반환)
//   POST /api/rooms/:roomId/recording/stop   → 방 녹음 중지
//   GET  /api/rooms/:roomId/recording/status → { recording, egressId, startedAt }
//
//   ★ 인프라: talk-redis + talk-livekit-egress (Egress 가 Redis 로 LiveKit 과 통신).
//     room-composite 는 egress 의 웹 렌더러를 사용 → egress 컨테이너 SYS_ADMIN 필요(설정됨).
//   ★ 파일: egress /out → 호스트 ../server/uploads/recordings (= talk-server /app/uploads/recordings)
// ══════════════════════════════════════════════════════════════════════

// 방별 진행 중 녹음 1건: Map<roomName, {egressId, startedAt, filepath, by}>
const _recEgress = new Map()
function _lkRoomName(roomId) { return `talk-${String(roomId).replace(/-/g, '').slice(0, 12)}` }
function _lkConf() {
  return {
    apiKey:    process.env.LIVEKIT_API_KEY    || 'talk_key',
    apiSecret: process.env.LIVEKIT_API_SECRET || 'talk_secret_2026',
    host:      `http://${process.env.LIVEKIT_HOST || 'talk-livekit'}:${process.env.LIVEKIT_PORT || 7880}`,
  }
}

app.post('/api/rooms/:roomId/recording/start', auth, async (req, res) => {
  const { roomId } = req.params
  try {
    const { rows: member } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, req.user.id]
    )
    if (!member.length) return res.status(403).json({ error: '방 멤버가 아닙니다' })

    // 녹취 권한 — 요청자 member_type 정책
    const { rows: myTypeRow } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [req.user.id]
    )
    const myMemberType = Number(myTypeRow[0]?.member_type ?? 1)
    if (getPolicy(myMemberType, myMemberType).allow_record !== true) {
      return res.status(403).json({ error: '녹취 권한이 없습니다' })
    }

    // [NEW 2026-06-23] 개별(참가자) 녹음 — targetIdentity 지정 시 ParticipantEgress
    {
      const _ti = (req.body || {}).targetIdentity
      const _tn = (req.body || {}).targetName
      if (_ti) {
        const prec = await _startParticipantEgress(roomId, _ti, _tn || _ti, req.user.id)
        if (!prec) return res.status(500).json({ error: '개별 녹취 시작 실패 (Egress 미지원/오류)' })
        return res.json({ ok: true, recordings: [{ egressId: prec.egressId, identity: _ti, name: _tn || _ti, startedAt: prec.startedAt }] })
      }
    }

    const roomName = _lkRoomName(roomId)

    // 이미 녹음 중이면 그대로 반환 (방당 1건)
    if (_recEgress.has(roomName)) {
      const cur = _recEgress.get(roomName)
      return res.json({ ok: true, already: true, egressId: cur.egressId, startedAt: cur.startedAt })
    }

    let sdk
    try { sdk = await import('livekit-server-sdk') }
    catch { return res.status(500).json({ error: 'LiveKit SDK 미설치 (npm install livekit-server-sdk)' }) }
    const { EgressClient, EncodedFileOutput } = sdk
    if (!EgressClient) return res.status(500).json({ error: 'EgressClient 미지원 SDK 버전' })

    const { apiKey, apiSecret, host } = _lkConf()
    const egressClient = new EgressClient(host, apiKey, apiSecret)

    const d = new Date()
    const p2 = n => String(n).padStart(2, '0')
    const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`
    // 음성 전용 → OGG. /out 은 egress 컨테이너에 마운트됨.
    const filepath = `/out/${roomName}_${stamp}.ogg`

    const output = EncodedFileOutput
      ? { file: new EncodedFileOutput({ filepath }) }
      : { file: { filepath } }

    // 방 전체 합성, 음성만 (audioOnly)
    const info = await egressClient.startRoomCompositeEgress(roomName, output, { audioOnly: true })

    const rec = { egressId: info.egressId, startedAt: Date.now(), filepath, by: req.user.id }
    _recEgress.set(roomName, rec)
    log.info(`[recording/start] room=${roomName} egress=${info.egressId} (room-composite/audio)`)
    res.json({ ok: true, egressId: info.egressId, startedAt: rec.startedAt })
  } catch (e) {
    log.error('[recording/start]', e)
    res.status(500).json({ error: '녹취 시작 실패: ' + (e?.message || 'unknown') })
  }
})

app.post('/api/rooms/:roomId/recording/stop', auth, async (req, res) => {
  const { roomId } = req.params
  try {
    const { rows: member } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, req.user.id]
    )
    if (!member.length) return res.status(403).json({ error: '방 멤버가 아닙니다' })

    // [NEW 2026-06-23] 개별 녹음 중지 — targetIdentity 지정 시
    {
      const _ti = (req.body || {}).targetIdentity
      if (_ti) {
        // [CHANGE 2026-06-25] 즉시 응답 + 백그라운드 보관. (보관은 파일 안정화 대기로 수 초~수십 초 소요)
        //   → 녹취 종료 버튼/창 나가기 모두 지연 없이 반환. 완료 시 rec_record_ready push.
        _stopAndArchivePartEgress(roomId, _ti).catch(e => log.warn('[개별녹취 stop async]', e?.message))
        return res.json({ ok: true, stopped: true, targetIdentity: _ti })
      }
    }

    const roomName = _lkRoomName(roomId)
    if (!_recEgress.has(roomName)) return res.json({ ok: true, stopped: false }) // 녹음 중 아님
    // [CHANGE 2026-06-21] 수동 중지도 암호화 보관 경로 사용 — 채널 참여자 조회 후 _stopAndArchiveEgress
    const { rows: chR } = await query(
      `SELECT id, participants FROM call_channels WHERE room_id=$1 ORDER BY started_at DESC LIMIT 1`, [roomId]
    )
    let parts = []; try { parts = JSON.parse(chR[0]?.participants || '[]') } catch {}
    await _stopAndArchiveEgress(roomId, chR[0]?.id || null, parts)
    log.info(`[recording/stop] room=${roomName} (보관 완료)`)
    res.json({ ok: true, stopped: true })
  } catch (e) {
    log.error('[recording/stop]', e)
    res.status(500).json({ error: '녹취 중지 실패: ' + (e?.message || 'unknown') })
  }
})

app.get('/api/rooms/:roomId/recording/status', auth, async (req, res) => {
  const roomName = _lkRoomName(req.params.roomId)
  const cur = _recEgress.get(roomName)
  const prefix = roomName + '::'
  const participants = []
  for (const k of _recPartEgress.keys()) if (k.startsWith(prefix)) participants.push(k.slice(prefix.length))
  res.json({ recording: !!cur, egressId: cur?.egressId || null, startedAt: cur?.startedAt || null, participants })
})

// ════════════════════════════════════════════════════════════════════════
// [NEW 2026-06-21] 통화 녹취 — 시스템 녹취(자동 ON, AES 암호화 저장) + 개인별 wav 다운로드(참여자만)
//   · 시스템 녹취: 통화 입장(livekit-token) 시 자동으로 room-composite egress(전체 믹스/음성) 시작.
//   · 통화 종료(마지막 참가자 leave) 시 자동 중지 → .ogg 안정화 대기 → AES-256-GCM 암호화 저장(.enc) → call_recordings 등록.
//   · 다운로드: 그 통화 '참여자'만 → 복호화 → ffmpeg ogg→wav → 스트림.
//   · 멀티플랫폼 일관: 전부 서버 처리. 웹/안드/iOS 는 '다운로드 버튼' 하나로 동일.
// ════════════════════════════════════════════════════════════════════════
// [CHANGE 2026-06-24] egress(/out) 가 .ogg 를 쓰는 마운트 루트는 recordings/ 그대로 유지.
//   서버는 그 .ogg 를 읽어 암호화한 .enc 를 recordings/system/ 에 저장한다.
const EGRESS_OUT_DIR = path.join(__dirname, 'uploads', 'recordings')          // egress 원본 .ogg 출력(도커 /out 마운트)
const EGRESS_REC_DIR = path.join(__dirname, 'uploads', 'recordings', 'system') // 시스템 암호화 녹취 .enc 저장
try { fs.mkdirSync(EGRESS_OUT_DIR, { recursive: true }) } catch {}
try { fs.mkdirSync(EGRESS_REC_DIR, { recursive: true }) } catch {}

// 암호화 키: REC_ENC_KEY(hex64 또는 임의문자열) → 32바이트. 없으면 LIVEKIT secret 파생(경고).
const _recEncKey = (() => {
  const k = process.env.REC_ENC_KEY || ''
  if (/^[0-9a-fA-F]{64}$/.test(k)) return Buffer.from(k, 'hex')
  if (k) return crypto.createHash('sha256').update(k).digest()
  log.warn('[녹취] REC_ENC_KEY 미설정 — LIVEKIT_API_SECRET 파생 키 사용(운영시 REC_ENC_KEY 설정 권장)')
  return crypto.createHash('sha256').update(process.env.LIVEKIT_API_SECRET || 'talk_rec_default').digest()
})()

// 파일 암호화: [12B IV][16B TAG][ciphertext] 형식으로 destPath 에 기록
function _encFileSync(srcPath, destPath) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', _recEncKey, iv)
  const data = fs.readFileSync(srcPath)
  const enc = Buffer.concat([cipher.update(data), cipher.final()])
  fs.writeFileSync(destPath, Buffer.concat([iv, cipher.getAuthTag(), enc]))
}
// 복호화 → Buffer
function _decFileSync(encPath) {
  const buf = fs.readFileSync(encPath)
  const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), enc = buf.subarray(28)
  const d = crypto.createDecipheriv('aes-256-gcm', _recEncKey, iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(enc), d.final()])
}

// call_recordings 테이블 보장
let _recTableReady = false
async function _ensureRecTable() {
  if (_recTableReady) return
  await query(`
    CREATE TABLE IF NOT EXISTS call_recordings (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      channel_id   UUID,
      room_id      UUID,
      room_name    TEXT,
      enc_file     TEXT,
      participants JSONB DEFAULT '[]'::jsonb,
      started_at   TIMESTAMPTZ,
      ended_at     TIMESTAMPTZ DEFAULT NOW(),
      duration_sec INTEGER DEFAULT 0
    )`).catch(e => log.warn('[녹취] 테이블 생성:', e?.message))
  _recTableReady = true
}

// 파일이 존재하고 크기가 안정될 때까지 대기 (egress 가 .ogg 마저 쓰는 race 처리)
function _waitFileStable(filePath, timeoutMs) {
  return new Promise(resolve => {
    const start = Date.now(); let lastSize = -1, stable = 0
    const tick = () => {
      let st = null; try { st = fs.statSync(filePath) } catch {}
      if (st && st.size > 0) {
        if (st.size === lastSize) { if (++stable >= 3) return resolve(true) }
        else { stable = 0; lastSize = st.size }
      }
      if (Date.now() - start > timeoutMs) return resolve(!!(st && st.size > 0))
      setTimeout(tick, 1000)
    }
    tick()
  })
}

// 녹취 시작(코어) — 권한검사 없음(시스템 녹취). 방당 1건(_recEgress dedup).
async function _startRoomEgress(roomId, byUserId) {
  const roomName = _lkRoomName(roomId)
  if (_recEgress.has(roomName)) return _recEgress.get(roomName)
  // 자리맡기: 동시 입장 race 로 이중 시작 방지
  _recEgress.set(roomName, { egressId: null, startedAt: Date.now(), filepath: null, by: byUserId || null, _pending: true })
  let sdk
  try { sdk = await import('livekit-server-sdk') }
  catch { _recEgress.delete(roomName); log.warn('[녹취] SDK 미설치'); return null }
  const { EgressClient, EncodedFileOutput } = sdk
  if (!EgressClient) { _recEgress.delete(roomName); log.warn('[녹취] EgressClient 미지원'); return null }
  const { apiKey, apiSecret, host } = _lkConf()
  const egressClient = new EgressClient(host, apiKey, apiSecret)
  const d = new Date(); const p2 = n => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${p2(d.getMonth()+1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`
  const filepath = `/out/${roomName}_${stamp}.ogg`
  const output = EncodedFileOutput ? { file: new EncodedFileOutput({ filepath }) } : { file: { filepath } }
  try {
    const info = await egressClient.startRoomCompositeEgress(roomName, output, { audioOnly: true })
    const rec = { egressId: info.egressId, startedAt: Date.now(), filepath, by: byUserId || null }
    _recEgress.set(roomName, rec)
    log.info(`[녹취 시작] room=${roomName} egress=${info.egressId}`)
    return rec
  } catch (e) { _recEgress.delete(roomName); log.warn('[녹취 시작 실패]', e?.message); return null }
}

// 녹취 중지 + 암호화 보관 — 통화 종료/수동중지 시 호출(fire-and-forget 가능)
async function _stopAndArchiveEgress(roomId, channelId, participants) {
  const roomName = _lkRoomName(roomId)
  const cur = _recEgress.get(roomName)
  if (!cur || cur._pending) { _recEgress.delete(roomName); return }
  _recEgress.delete(roomName)
  try {
    const sdk = await import('livekit-server-sdk')
    const { apiKey, apiSecret, host } = _lkConf()
    const egressClient = new sdk.EgressClient(host, apiKey, apiSecret)
    try { await egressClient.stopEgress(cur.egressId) } catch (e) { log.warn('[녹취 중지]', e?.message) }
  } catch {}
  const base = path.basename(cur.filepath || '')
  if (!base) return
  const oggPath = path.join(EGRESS_OUT_DIR, base)  // [CHANGE 2026-06-24] egress 원본 .ogg 는 recordings/ 루트
  const ok = await _waitFileStable(oggPath, 30000)
  if (!ok) { log.warn(`[녹취 보관] 파일 미생성/불안정: ${oggPath}`); return }
  const encPath = path.join(EGRESS_REC_DIR, base + '.enc')  // [CHANGE 2026-06-24] 암호화 파일은 recordings/system/ 저장
  try { _encFileSync(oggPath, encPath); fs.unlinkSync(oggPath) }
  catch (e) { log.warn('[녹취 암호화]', e?.message); return }
  const partIds = (participants || []).map(p => p && p.id).filter(Boolean)
  try {
    await _ensureRecTable()
    await query(
      `INSERT INTO call_recordings (channel_id, room_id, room_name, enc_file, participants, started_at, duration_sec)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)`,
      [channelId || null, roomId, roomName, path.basename(encPath),
       JSON.stringify(partIds), new Date(cur.startedAt),
       Math.max(0, Math.round((Date.now() - cur.startedAt) / 1000))]
    )
    log.info(`[녹취 보관] room=${roomName} enc=${path.basename(encPath)} 참여자=${partIds.length}명`)
    // [2026-06-21] 녹취 저장 완료 → 말풍선 다운로드 버튼이 뜨도록 방에 알림
    if (channelId) { try { await broadcast(roomId, { type: 'call_recording_ready', channelId, roomId }) } catch {} }
  } catch (e) { log.warn('[녹취 보관 INSERT]', e?.message) }
}

// GET /api/recordings/mine — 내가 참여한 통화 녹취 목록
app.get('/api/call-recordings/mine', auth, async (req, res) => {
  try {
    await _ensureRecTable()
    const { rows } = await query(
      `SELECT cr.id, cr.room_id, cr.started_at, cr.ended_at, cr.duration_sec, r.name AS room_name
         FROM call_recordings cr
         LEFT JOIN rooms r ON r.id = cr.room_id
        WHERE cr.participants @> $1::jsonb
        ORDER BY cr.ended_at DESC LIMIT 200`,
      [JSON.stringify([req.user.id])]
    )
    res.json({ recordings: rows })
  } catch (e) { log.error('[recordings/mine]', e?.message); res.status(500).json({ error: '목록 조회 실패' }) }
})

// GET /api/recordings/:id/download — 그 통화 참여자만 → 복호화 → wav 스트림
app.get('/api/call-recordings/:id/download', auth, async (req, res) => {
  try {
    await _ensureRecTable()
    const { rows } = await query(`SELECT * FROM call_recordings WHERE id=$1`, [req.params.id])
    const rec = rows[0]
    if (!rec) return res.status(404).json({ error: '녹취 없음' })
    const parts = Array.isArray(rec.participants) ? rec.participants : []
    if (!parts.includes(req.user.id)) return res.status(403).json({ error: '이 통화의 참여자만 다운로드할 수 있습니다' })
    const encPath = path.join(EGRESS_REC_DIR, rec.enc_file)
    if (!fs.existsSync(encPath)) return res.status(404).json({ error: '파일 없음' })

    const stamp = new Date(rec.started_at || rec.ended_at || Date.now())
    const p2 = n => String(n).padStart(2, '0')
    const fnameWav = `통화녹취_${stamp.getFullYear()}${p2(stamp.getMonth()+1)}${p2(stamp.getDate())}_${p2(stamp.getHours())}${p2(stamp.getMinutes())}.wav`

    const tmpOgg = path.join(EGRESS_REC_DIR, `.tmp_${req.params.id}.ogg`)
    const tmpWav = path.join(EGRESS_REC_DIR, `.tmp_${req.params.id}.wav`)
    fs.writeFileSync(tmpOgg, _decFileSync(encPath))
    const { execFile } = require('child_process')
    execFile('ffmpeg', ['-y','-i',tmpOgg,'-vn','-acodec','pcm_s16le','-ar','44100','-ac','1',tmpWav],
      { timeout: 120000 }, (err) => {
        try { fs.unlinkSync(tmpOgg) } catch {}
        if (err || !fs.existsSync(tmpWav)) {
          log.warn('[녹취 다운로드] ffmpeg 실패 — ogg 원본 제공:', err?.message)
          res.setHeader('Content-Type', 'audio/ogg')
          res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fnameWav.replace(/\.wav$/, '.ogg'))}`)
          return res.end(_decFileSync(encPath))
        }
        res.setHeader('Content-Type', 'audio/wav')
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fnameWav)}`)
        const stream = fs.createReadStream(tmpWav)
        stream.pipe(res)
        stream.on('close', () => { try { fs.unlinkSync(tmpWav) } catch {} })
      })
  } catch (e) { log.error('[recordings/download]', e?.message); res.status(500).json({ error: '다운로드 실패' }) }
})

// GET /api/call-recordings/by-channel/:channelId — 그 통화 녹취 존재/다운로드가능 여부(말풍선 버튼 표시용)
app.get('/api/call-recordings/by-channel/:channelId', auth, async (req, res) => {
  try {
    await _ensureRecTable()
    const { rows } = await query(
      `SELECT participants FROM call_recordings WHERE channel_id=$1 ORDER BY ended_at DESC LIMIT 1`,
      [req.params.channelId]
    )
    const rec = rows[0]
    const parts = rec && Array.isArray(rec.participants) ? rec.participants : []
    res.json({ exists: !!rec, canDownload: !!rec && parts.includes(req.user.id) })
  } catch (e) { res.json({ exists: false, canDownload: false }) }
})

// GET /api/call-recordings/by-channel/:channelId/download — 채널 기준(참여자만) → wav
//   모바일/웹 call_record(ended) 말풍선의 "녹취 다운로드"가 channelId 로 바로 호출.
app.get('/api/call-recordings/by-channel/:channelId/download', auth, async (req, res) => {
  try {
    await _ensureRecTable()
    const { rows } = await query(
      `SELECT * FROM call_recordings WHERE channel_id=$1 ORDER BY ended_at DESC LIMIT 1`,
      [req.params.channelId]
    )
    const rec = rows[0]
    if (!rec) return res.status(404).json({ error: '녹취가 아직 준비 중이거나 없습니다' })
    const parts = Array.isArray(rec.participants) ? rec.participants : []
    if (!parts.includes(req.user.id)) return res.status(403).json({ error: '이 통화의 참여자만 다운로드할 수 있습니다' })
    const encPath = path.join(EGRESS_REC_DIR, rec.enc_file)
    if (!fs.existsSync(encPath)) return res.status(404).json({ error: '파일 없음' })
    const stamp = new Date(rec.started_at || rec.ended_at || Date.now())
    const p2 = n => String(n).padStart(2, '0')
    const fnameWav = `통화녹취_${stamp.getFullYear()}${p2(stamp.getMonth()+1)}${p2(stamp.getDate())}_${p2(stamp.getHours())}${p2(stamp.getMinutes())}.wav`
    const tmpOgg = path.join(EGRESS_REC_DIR, `.tmp_ch_${req.params.channelId}.ogg`)
    const tmpWav = path.join(EGRESS_REC_DIR, `.tmp_ch_${req.params.channelId}.wav`)
    fs.writeFileSync(tmpOgg, _decFileSync(encPath))
    const { execFile } = require('child_process')
    execFile('ffmpeg', ['-y','-i',tmpOgg,'-vn','-acodec','pcm_s16le','-ar','44100','-ac','1',tmpWav],
      { timeout: 120000 }, (err) => {
        try { fs.unlinkSync(tmpOgg) } catch {}
        if (err || !fs.existsSync(tmpWav)) {
          res.setHeader('Content-Type', 'audio/ogg')
          res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fnameWav.replace(/\.wav$/, '.ogg'))}`)
          return res.end(_decFileSync(encPath))
        }
        res.setHeader('Content-Type', 'audio/wav')
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fnameWav)}`)
        const st = fs.createReadStream(tmpWav); st.pipe(res)
        st.on('close', () => { try { fs.unlinkSync(tmpWav) } catch {} })
      })
  } catch (e) { log.error('[call-recordings/by-channel]', e?.message); res.status(500).json({ error: '다운로드 실패' }) }
})


// ════════════════════════════════════════════════════════════════════════
// [NEW 2026-06-23] 개별녹취 = 사용자별 통합녹취 (서버 Egress / RoomComposite)
//   · 녹취 희망 사용자가 opt-in → 그 사용자 소유의 '전체 믹스(통합)' .ogg(/out) 별도 생성.
//   · 옵션 켠 사용자마다 각자 별도 통합파일(각자 시작/중지). 3명 켜면 통합본 3개.
//   · 중지 시 AES 암호화 → call_recordings 등록(참여자=그 사용자 → 본인만 다운로드).
//   · 시스템 자동녹취(_startRoomEgress, 방당 1건)와 독립 병행.
// ════════════════════════════════════════════════════════════════════════
// key: `${roomName}::${identity}` → { egressId, startedAt, filepath, by, name }
const _recPartEgress = new Map()
const _partKey = (roomName, identity) => `${roomName}::${identity}`

async function _startParticipantEgress(roomId, identity, subjectName, byUserId) {
  const roomName = _lkRoomName(roomId)
  const key = _partKey(roomName, identity)
  if (_recPartEgress.has(key)) return _recPartEgress.get(key)
  _recPartEgress.set(key, { egressId: null, startedAt: Date.now(), filepath: null, by: byUserId, name: subjectName, roomId, _pending: true })
  let sdk
  try { sdk = await import('livekit-server-sdk') }
  catch { _recPartEgress.delete(key); log.warn('[개별녹취] SDK 미설치'); return null }
  const { EgressClient, EncodedFileOutput } = sdk
  if (!EgressClient) { _recPartEgress.delete(key); log.warn('[개별녹취] EgressClient 미지원'); return null }
  const { apiKey, apiSecret, host } = _lkConf()
  const egressClient = new EgressClient(host, apiKey, apiSecret)
  const d = new Date(); const p2 = n => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${p2(d.getMonth()+1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`
  const idShort = String(identity).replace(/-/g, '').slice(0, 8)
  const filepath = `/out/${roomName}_indiv-${idShort}_${stamp}.ogg`
  const output = EncodedFileOutput ? { file: new EncodedFileOutput({ filepath }) } : { file: { filepath } }
  try {
    // [2026-06-23] 사용자별 '통합녹취' — 방 전체 믹스(room-composite, 음성만)를 이 사용자 소유로 별도 생성.
    const info = await egressClient.startRoomCompositeEgress(roomName, output, { audioOnly: true })
    const rec = { egressId: info.egressId, startedAt: Date.now(), filepath, by: byUserId, name: subjectName, roomId }
    _recPartEgress.set(key, rec)
    log.info(`[개별녹취(통합) 시작] room=${roomName} owner=${identity} egress=${info.egressId}`)
    return rec
  } catch (e) { _recPartEgress.delete(key); log.warn('[개별녹취 시작 실패]', e?.message); return null }
}

async function _stopAndArchivePartEgress(roomId, identity) {
  const roomName = _lkRoomName(roomId)
  const key = _partKey(roomName, identity)
  const cur = _recPartEgress.get(key)
  if (!cur || cur._pending) { _recPartEgress.delete(key); return }
  _recPartEgress.delete(key)
  try {
    const sdk = await import('livekit-server-sdk')
    const { apiKey, apiSecret, host } = _lkConf()
    const egressClient = new sdk.EgressClient(host, apiKey, apiSecret)
    try { await egressClient.stopEgress(cur.egressId) } catch (e) { log.warn('[개별녹취 중지]', e?.message) }
  } catch {}
  const base = path.basename(cur.filepath || '')
  if (!base) return
  const oggPath = path.join(EGRESS_OUT_DIR, base)  // [CHANGE 2026-06-24] egress 원본 .ogg 는 recordings/ 루트
  const ok = await _waitFileStable(oggPath, 30000)
  if (!ok) { log.warn(`[개별녹취 보관] 파일 미생성/불안정: ${oggPath}`); return }
  const encPath = path.join(EGRESS_REC_DIR, base + '.enc')  // [CHANGE 2026-06-24] 암호화 파일은 recordings/system/ 저장
  try { _encFileSync(oggPath, encPath); fs.unlinkSync(oggPath) }
  catch (e) { log.warn('[개별녹취 암호화]', e?.message); return }
  // 다운로드 권한: 통합본 소유자(opt-in 한 사용자) 본인만
  const partIds = Array.from(new Set([identity, cur.by].filter(Boolean)))
  const durSec = Math.max(0, Math.round((Date.now() - cur.startedAt) / 1000))
  try {
    await _ensureRecTable()
    await query(`ALTER TABLE call_recordings ADD COLUMN IF NOT EXISTS subject_name TEXT`).catch(() => {})
    const ins = await query(
      `INSERT INTO call_recordings (room_id, room_name, enc_file, participants, started_at, duration_sec, subject_name)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7) RETURNING id`,
      [roomId, roomName, path.basename(encPath), JSON.stringify(partIds),
       new Date(cur.startedAt), durSec, cur.name || null]
    )
    const recId = ins.rows[0]?.id || null
    log.info(`[개별녹취 보관] room=${roomName} subject=${cur.name} enc=${path.basename(encPath)} recId=${recId} 참여자=${partIds.length}`)
    // [NEW 2026-06-25] 사용자녹취 완료 → 소유자 본인에게만 push → 채팅에 '녹화' 말풍선 표시
    //   (브라우저·Flutter 공통). 다운로드는 GET /api/call-recordings/:id/download (참여자=본인 검증).
    const ownerId = cur.by || identity
    if (recId && ownerId) {
      try {
        broadcastTo(ownerId, {
          type: 'rec_record_ready',
          roomId,
          recordingId: recId,
          durationSec: durSec,
          ownerName: cur.name || null,
        })
      } catch (e) { log.warn('[개별녹취 push]', e?.message) }
    }
  } catch (e) { log.warn('[개별녹취 보관 INSERT]', e?.message) }
}

// 수락 시: created_by = NULL 로 초기화 (pending 해제) + 상대방 WS 알림
app.put('/api/rooms/:roomId/accept', auth, async (req, res) => {
  const { roomId } = req.params
  try {
    const { rows: check } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, req.user.id]
    )
    if (!check.length) return res.status(403).json({ error: '방 멤버가 아닙니다' })

    // [FIX S1] created_by + status 동시 초기화 — DB 정합성 보장
    await query('UPDATE rooms SET created_by=NULL, status=NULL WHERE id=$1', [roomId])

    // 방 생성자(요청자)에게 수락 알림
    const { rows: members } = await query(
      'SELECT user_id FROM room_members WHERE room_id=$1 AND user_id!=$2', [roomId, req.user.id]
    )
    const requesterId_put = members[0]?.user_id
    // [FIX] chat_requests.status → 'accepted' 갱신
    // 미갱신 시 WS 재연결 후 missed_notifications가 pending 복원 → 수락/거절 카드 재등장
    if (requesterId_put) {
      await query(
        `UPDATE chat_requests SET status='accepted', responded_at=NOW()
         WHERE requester_id=$1 AND target_id=$2 AND status='pending'`,
        [requesterId_put, req.user.id]
      ).catch(() => {})
    }
    for (const m of members) {
      sendToUser(m.user_id, {
        type: 'room_accepted',
        roomId,
        accepterId:   req.user.id,
        accepterName: cleanDisplayName(req.user.displayName, req.user.username),
      })
    }
    res.json({ ok: true })
  } catch (e) { log.error('[room/accept]', e); res.status(500).json({ error: '서버 오류' }) }
})

// POST /api/rooms/:roomId/accept — PUT의 POST alias (클라이언트 호환)
// [FIX 2026-03-20] 클라이언트 roomAPI.acceptDirect()가 POST로 호출하므로 alias 추가
app.post('/api/rooms/:roomId/accept', auth, async (req, res) => {
  const { roomId } = req.params
  try {
    const { rows: check } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, req.user.id]
    )
    if (!check.length) return res.status(403).json({ error: '방 멤버가 아닙니다' })

    // status, created_by 초기화 → 즉시 활성
    await query('UPDATE rooms SET created_by=NULL, status=NULL WHERE id=$1', [roomId])

    const { rows: members } = await query(
      'SELECT user_id FROM room_members WHERE room_id=$1 AND user_id!=$2', [roomId, req.user.id]
    )
    const accepterName = cleanDisplayName(req.user.displayName, req.user.username)
    const requesterId  = members[0]?.user_id  // A(요청자) ID

    // [FIX] chat_requests.status → 'accepted' 갱신
    // 미갱신 시: WS 재연결 → missed_notifications가 chat_requests 기반으로 pending 복원
    //           → 이미 활성화된 대화에 수락/거절 카드 재등장 버그
    if (requesterId) {
      await query(
        `UPDATE chat_requests SET status='accepted', responded_at=NOW()
         WHERE requester_id=$1 AND target_id=$2 AND status='pending'`,
        [requesterId, req.user.id]
      ).catch(() => {})
    }

    // 수락 시스템 메시지 INSERT + broadcast (A/B 모두 수신)
    await insertSystemMsg(roomId, req.user.id, accepterName, 'direct_accepted', {
      targetName: accepterName,
    })

    for (const m of members) {
      // A(요청자)에게 수락 WS 알림
      sendToUser(m.user_id, {
        type: 'room_accepted',
        roomId,
        accepterId:   req.user.id,
        accepterName,
      })
      // A 오프라인이면 Web Push
      const isOnline = onlineByUser.has(String(m.user_id))
      if (!isOnline) {
        sendPush(m.user_id, {
          title: `${accepterName}님이 1:1 채팅 요청을 수락했습니다`,
          body:  '대화를 시작해보세요!',
          tag:   `direct-accepted-${roomId}`,
          url:   '/chat',
        }).catch(() => {})
      }
    }

    // [FIX S2] B(수락자) 자신에게도 direct_status_changed 발송
    // actorId: requesterId(A) → B 측 removePendingDirectRequest(A) 정상 동작
    sendToUser(req.user.id, {
      type:          'direct_status_changed',
      roomId,
      status:        'active',
      myStatus:      'active',
      actorId:       requesterId || req.user.id,
      actorName:     accepterName,
      requesterRole: 'receiver',
      room:          { id: roomId, status: null },
    })

    res.json({ ok: true })
  } catch (e) { log.error('[room/accept POST]', e); res.status(500).json({ error: '서버 오류' }) }
})

// POST /api/rooms/:roomId/reject — 1:1 채팅 거절
// [FIX] 방 삭제 금지 — status='rejected'로 변경 + 시스템 메시지 표시
// A(요청자) 화면에는 거절 시스템 메시지 + 재요청 배너가 남아있어야 함
app.post('/api/rooms/:roomId/reject', auth, async (req, res) => {
  const { roomId } = req.params
  try {
    const { rows: check } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, req.user.id]
    )
    if (!check.length) return res.status(403).json({ error: '방 멤버가 아닙니다' })

    const rejecterName = cleanDisplayName(req.user.displayName, req.user.username)

    log.info(`[room/reject] roomId:${roomId} by:${req.user.id}`)
    // 방 status를 'rejected'로 변경 (삭제 안 함)
    await query(`UPDATE rooms SET status='rejected' WHERE id=$1`, [roomId])

    // 거절 시스템 메시지 삽입 + broadcast (A에게도 표시)
    await insertSystemMsg(roomId, req.user.id, rejecterName, 'direct_rejected', {
      targetName: rejecterName,
    })

    // 요청자(A)에게 거절 WS 이벤트 전송 — 방 삭제 없이 상태만 변경
    const { rows: members } = await query(
      'SELECT user_id FROM room_members WHERE room_id=$1 AND user_id!=$2', [roomId, req.user.id]
    )
    for (const m of members) {
      sendToUser(m.user_id, {
        type:       'direct_request_result',
        action:     'rejected',
        targetName: rejecterName,
        targetId:   req.user.id,
        roomId,
      })
      // A 오프라인이면 Web Push
      const isOnlineA = onlineByUser.has(String(m.user_id))
      if (!isOnlineA) {
        sendPush(m.user_id, {
          title: `${rejecterName}님이 채팅 요청을 거절했습니다`,
          body:  '다시 요청하거나 다른 방법으로 연락해보세요.',
          tag:   `direct-rejected-${roomId}`,
          url:   '/chat',
        }).catch(() => {})
      }
    }
    sendToUser(req.user.id, { type:'room_status_changed', roomId, status:'rejected' })

    res.json({ ok: true })
  } catch (e) { log.error('[room/reject POST]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/rooms
app.get('/api/rooms', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT r.id, r.type, r.scope, r.tenant_id, r.created_by, r.created_at, r.status AS room_status,
              ARRAY(SELECT rm2.user_id FROM room_members rm2 WHERE rm2.room_id=r.id) AS members,
              -- [PERF] JOIN 제거 — email 직접 서브쿼리 (인덱스 활용)
              EXISTS(
                SELECT 1 FROM room_members rmb
                JOIN users ub ON ub.id=rmb.user_id AND ub.email='alimtalk@system.talk'
                WHERE rmb.room_id=r.id
              ) AS is_bot_room,
              CASE
                WHEN r.type='direct' THEN COALESCE(
                  (SELECT u.username FROM room_members rm_p
                   JOIN users u ON u.id=rm_p.user_id
                   WHERE rm_p.room_id=r.id AND rm_p.user_id!=$1 LIMIT 1),
                  (SELECT u.username FROM messages m
                   JOIN users u ON u.id=m.sender_id
                   WHERE m.room_id=r.id AND m.sender_id!=$1 AND m.msg_type!='system'
                   ORDER BY m.created_at DESC LIMIT 1),
                  r.name
                )
                ELSE r.name
              END AS name,
              -- [NEW] 전달 메시지 창 멤버 목록에 테넌트명 표시용
              CASE
                WHEN r.type='direct' THEN (
                  SELECT t.tenant_name FROM room_members rm_t
                  JOIN users u_t ON u_t.id=rm_t.user_id
                  JOIN tenants t ON t.id=u_t.tenant_id
                  WHERE rm_t.room_id=r.id AND rm_t.user_id!=$1 LIMIT 1
                )
                ELSE (SELECT t.tenant_name FROM tenants t WHERE t.id=r.tenant_id)
              END AS tenant_name,
              CASE
                WHEN r.type='direct' AND r.created_by IS NOT NULL AND r.created_by != $1
                     AND r.status IS DISTINCT FROM 'rejected' THEN
                  (SELECT u.username FROM users u WHERE u.id = r.created_by LIMIT 1)
                ELSE NULL
              END AS requester_name,
              CASE
                WHEN r.type='direct' AND r.created_by = $1 THEN
                  CASE
                    WHEN r.status = 'rejected' THEN 'rejected'
                    WHEN EXISTS(
                      SELECT 1 FROM chat_requests cr
                      JOIN room_members rm ON rm.room_id = r.id AND rm.user_id != $1
                      WHERE cr.requester_id=$1 AND cr.target_id=rm.user_id AND cr.status='pending'
                    ) THEN 'pending_sent'
                    ELSE 'pre_request'
                  END
                ELSE NULL
              END AS sender_status,
              -- [NEW 2026-06-24] 최종 메시지/시간/안읽음 — 앱 첫 로드 시 채팅목록 표시용
              (SELECT CASE
                        WHEN COALESCE(m.is_deleted,FALSE) THEN '메시지가 삭제되었습니다'
                        WHEN m.msg_type='image' THEN '사진'
                        WHEN m.msg_type='file'  THEN '파일'
                        WHEN m.msg_type IN ('video_invite','voice_invite','callRecord','call_record') THEN '통화'
                        ELSE m.content
                      END
                 FROM messages m WHERE m.room_id=r.id
                ORDER BY m.created_at DESC LIMIT 1) AS "lastMessage",
              (SELECT m.created_at FROM messages m WHERE m.room_id=r.id
                ORDER BY m.created_at DESC LIMIT 1) AS "lastMessageAt",
              (SELECT COUNT(*)::int FROM messages m
                 LEFT JOIN message_reads mrd ON mrd.room_id=m.room_id AND mrd.user_id=$1
                WHERE m.room_id=r.id
                  AND m.sender_id!=$1
                  AND m.msg_type!='system'
                  AND m.created_at > COALESCE(mrd.last_read_at, rm.joined_at)) AS "unreadCount",
              -- [NEW 2026-06-24] direct 방 차단 여부 — 나/상대 간 user_blocks 양방향 존재 시 TRUE
              (r.type='direct' AND EXISTS(
                 SELECT 1 FROM room_members rmx
                  JOIN user_blocks ub
                    ON (ub.blocker_id=$1 AND ub.blocked_id=rmx.user_id)
                    OR (ub.blocker_id=rmx.user_id AND ub.blocked_id=$1)
                  WHERE rmx.room_id=r.id AND rmx.user_id!=$1
              )) AS is_blocked
       FROM rooms r JOIN room_members rm ON rm.room_id=r.id
       WHERE rm.user_id=$1
       ORDER BY "lastMessageAt" DESC NULLS LAST, r.created_at DESC`, [req.user.id]
    );
    res.json(rows.map(r => ({
      ...r,
      status: r.is_blocked
        ? 'blocked'
        : r.room_status === 'closed'
          ? 'closed'
          : r.requester_name
            ? 'pending'
            : (r.sender_status || undefined),
      requesterName: r.requester_name || undefined,
      tenantName: r.tenant_name || undefined,  // [NEW] 전달 메시지 창용 테넌트명
      isBotRoom: r.is_bot_room === true,
    })));
  } catch (e) { log.error('[rooms]', e); res.status(500).json({ error:'서버 오류' }); }
});


// ══════════════════════════════════════════════════════════════
// POST /api/direct/request — 1:1 대화 요청 통합 엔드포인트
// action: 'request' | 'accept' | 'reject'
// 설계 원칙:
//   - 같은 두 사람 간 방은 딱 1개 (UPSERT)
//   - 방은 절대 삭제 안 함
//   - direct_status_changed WS 이벤트로 양측 상태 동기화
// ══════════════════════════════════════════════════════════════
app.post('/api/direct/request', auth, async (req, res) => {
  const { targetId, action } = req.body
  // action: 'request' | 'accept' | 'reject'
  if (!targetId || !['request','accept','reject'].includes(action)) {
    return res.status(400).json({ error: '잘못된 요청' })
  }

  const myId   = req.user.id
  const myName = cleanDisplayName(req.user.displayName, req.user.username)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // ── 1. 같은 멤버 방 1개 보장 (UPSERT) ──
    // [FIX] room_members 기반 조회 (현재 멤버) + messages 기반 조회 (나간 경우 포함)
    // → 1:1방에서 한 명이 나가 room_members에서 제거됐어도 이전 방을 재사용
    const { rows: existRooms } = await client.query(
      `SELECT r.id, r.status FROM rooms r
       WHERE r.type='direct'
         AND (
           -- 케이스 1: 두 멤버 모두 현재 방 멤버
           (
             EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$1)
             AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$2)
             AND (SELECT COUNT(*) FROM room_members rm WHERE rm.room_id=r.id) = 2
           )
           OR
           -- 케이스 2: 나간 경우 — 방에 두 멤버가 있었던 모든 경우 식별
           -- (system 메시지 포함, 한 쪽만 보냈거나 대화 전 나간 경우도 포함)
           (
             r.status IN ('closed','request_cancelled')
             AND (
               (EXISTS(SELECT 1 FROM room_left_history rlh WHERE rlh.room_id=r.id AND rlh.user_id=$1)
                OR EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$1))
               AND
               (EXISTS(SELECT 1 FROM room_left_history rlh WHERE rlh.room_id=r.id AND rlh.user_id=$2)
                OR EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$2)
                OR EXISTS(SELECT 1 FROM messages m WHERE m.room_id=r.id AND m.sender_id=$2))
             )
           )
         )
       ORDER BY r.created_at ASC LIMIT 1`,
      [myId, targetId]
    )

    let roomId, isNew = false
    if (existRooms.length) {
      roomId = existRooms[0].id
    } else {
      // 최초 생성
      const { rows: tRows } = await client.query(
        `SELECT username FROM users WHERE id=$1`, [targetId]
      )
      const { rows: rRows } = await client.query(
        `INSERT INTO rooms (name,type,scope,created_by) VALUES ($1,'direct','direct',$2) RETURNING id`,
        [tRows[0]?.username || '알수없음', myId]
      )
      roomId = rRows[0].id
      await client.query(
        `INSERT INTO room_members (room_id,user_id) VALUES ($1,$2),($1,$3)`,
        [roomId, myId, targetId]
      )
      isNew = true
    }

    // ── 2. 액션별 상태 처리 ──
    let newStatus, systemMsgContent, wsStatus

    if (action === 'request') {
      // ── [ERP 사내] 같은 테넌트 ERP 회원끼리는 수락/거절 없이 즉시 대화 시작 ──
      const { rows: bothTypes } = await client.query(
        `SELECT u.id, t.member_type, u.tenant_id,
                u.is_external_visible AS u_ext, t.is_external_visible AS t_ext
         FROM users u JOIN tenants t ON t.id=u.tenant_id
         WHERE u.id=ANY($1::uuid[])`,
        [[myId, targetId]]
      )
      const myInfo     = bothTypes.find(r => r.id === myId)
      const targetInfo = bothTypes.find(r => r.id === targetId)
      const isSameTenantErp =
        myInfo && targetInfo &&
        Number(myInfo.member_type) === 1 &&
        Number(targetInfo.member_type) === 1 &&
        myInfo.tenant_id === targetInfo.tenant_id

      // [2026-06-12] 주소록 자동수락 — 이미 accepted 된 연락처면 요청/수락 없이 바로 active
      const { rows: accContact } = await client.query(
        `SELECT 1 FROM contact_requests
          WHERE status='accepted'
            AND ((from_user_id=$1 AND to_user_id=$2) OR (from_user_id=$2 AND to_user_id=$1))
          LIMIT 1`,
        [myId, targetId]
      )
      const isAcceptedContact = accContact.length > 0

      // [2026-06-12] 협업 대상 — 정책(group_access_policies.allow_direct)상 1:1 허용 + 외부노출이면
      //   accepted contact_requests 없이도 즉시 active. (주소록에 협업 대상으로 보이면 = 대화 권한 있음)
      //   기존엔 pending 으로 빠져 "요청 발송"만 되고 대화창이 안 열리던 문제 수정.
      let isPolicyDirectAllowed = false
      if (myInfo && targetInfo &&
          myInfo.tenant_id !== targetInfo.tenant_id &&
          targetInfo.u_ext === true && targetInfo.t_ext === true) {
        const { rows: polRows } = await client.query(
          `SELECT 1 FROM group_access_policies
            WHERE from_type=$1 AND to_type=$2 AND allow_direct=TRUE LIMIT 1`,
          [myInfo.member_type, targetInfo.member_type]
        )
        isPolicyDirectAllowed = polRows.length > 0
      }

      if (isSameTenantErp || isAcceptedContact || isPolicyDirectAllowed) {
        // 즉시 active — pending/수락 없이 바로 대화 가능
        newStatus        = 'active'
        wsStatus         = 'active'
        // [2026-06-12] 최초 생성 시에만 "대화방이 생성되었습니다" 시스템 메시지
        systemMsgContent = isNew ? '대화방이 생성되었습니다.' : null
        await client.query(
          `UPDATE rooms SET status=NULL, created_by=NULL WHERE id=$1`, [roomId]
        )
        await client.query(
          `UPDATE room_members SET joined_at=NOW() WHERE room_id=$1 AND joined_at IS NULL`, [roomId]
        )
        if (systemMsgContent) {
          // [2026-06-12] 중복 방지 — 같은 방에 동일 시스템 메시지가 이미 있으면 INSERT 안 함
          await client.query(
            `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
             SELECT $1,$2,$3,'system',$4
             WHERE NOT EXISTS (
               SELECT 1 FROM messages
                WHERE room_id=$1 AND msg_type='system' AND content=$4
             )`,
            [roomId, myId, myName, systemMsgContent]
          )
        }
        // chat_requests 불필요 — 바로 active
        await client.query('COMMIT')
        // 양측에 active 상태 즉시 전파
        const senderName = myName
        const { rows: targetNameRow } = await query(
          `SELECT username FROM users WHERE id=$1`, [targetId]
        )
        const targetName = targetNameRow[0]?.username || '상대방'
        // 요청자(sender)에게
        broadcastTo(myId, {
          type: 'direct_status_changed', roomId,
          status: 'active', myStatus: 'active',
          actorId: myId, actorName: senderName,
          requesterRole: 'sender',
          room: { id: roomId, type: 'direct', status: null,
            members: [myId, targetId], name: targetName },
        })
        // 수신자(receiver)에게
        broadcastTo(targetId, {
          type: 'direct_status_changed', roomId,
          status: 'active', myStatus: 'active',
          actorId: myId, actorName: senderName,
          requesterRole: 'receiver',
          room: { id: roomId, type: 'direct', status: null,
            members: [myId, targetId], name: senderName },
        })
        return res.json({ ok: true, roomId, status: 'active' })
      }

      // ── [방법1] 상호 요청 감지: 상대방이 이미 나에게 pending 요청 중이면 자동 수락 ──
      const { rows: counterReq } = await client.query(
        `SELECT id FROM chat_requests
         WHERE requester_id=$1 AND target_id=$2 AND status='pending'
         FOR UPDATE`,  // 동시 트랜잭션 레이스 컨디션 방지
        [targetId, myId]

      )

      if (counterReq.length > 0) {
        // 상호 요청 → 즉시 active 전환 (수락 과정 생략)
        newStatus        = 'active'
        wsStatus         = 'active'
        systemMsgContent = '서로 대화를 원해 자동으로 시작됩니다.'
        await client.query(
          `UPDATE chat_requests SET status='accepted', responded_at=NOW()
           WHERE requester_id=$1 AND target_id=$2 AND status='pending'`,
          [targetId, myId]
        )
        await client.query(
          `UPDATE rooms SET status=NULL, created_by=NULL WHERE id=$1`, [roomId]
        )
        await client.query(
          `UPDATE room_members SET joined_at=NOW() WHERE room_id=$1`, [roomId]
        )
      } else {
      // [FIX] closed 방인 경우 나간 멤버를 room_members에 재추가
      const roomStatus = existRooms[0]?.status
      if (roomStatus === 'closed' || roomStatus === 'request_cancelled') {
        // ── [이력 가시성 정책] ──────────────────────────────────────────
        // 남아있던 멤버 : room_members 행 유지 → joined_at 그대로 → 전체 이력 보임
        // 나간 후 재입장: room_members에서 제거됐다가 재추가 → joined_at=NOW() → 이후 이력만 보임
        // DO NOTHING: 이미 행이 있는 멤버(남아있던 사람)의 joined_at을 건드리지 않음
        await client.query(
          `INSERT INTO room_members (room_id, user_id)
           VALUES ($1,$2), ($1,$3)
           ON CONFLICT (room_id, user_id) DO NOTHING`,
          [roomId, myId, targetId]
        )
        // 재요청 시스템 메시지
        const { rows: myNameRows } = await client.query(
          `SELECT username FROM users WHERE id=$1`, [myId]
        ).catch(() => ({ rows: [] }))
        const myNameForMsg = myNameRows[0]?.username || '사용자'
        await client.query(
          `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
           VALUES ($1,$2,$3,'system',$4)`,
          [roomId, myId, myNameForMsg, `${myNameForMsg}님이 다시 대화를 요청했습니다.`]
        ).catch(() => {})
      }
      // 요청: A(요청자)→myStatus='pending_sent', B(수신자)→status='pending'
      // DB rooms.status는 'pending'으로 통일 (스키마 CHECK 제약 준수)
      newStatus = 'pending_sent'   // A 클라이언트 화면용 (DB 저장 안 함)
      wsStatus  = 'pending'         // B 클라이언트 + DB 저장값
      systemMsgContent = `${myName}님이 1:1 대화를 요청했습니다.`
      // [이력 가시성]
      // - closed/request_cancelled 재요청: DO NOTHING으로 처리됨 (위 블록)
      //   남아있던 멤버: joined_at 유지 → 전체 이력
      //   재입장 멤버:   joined_at=NOW() (신규 INSERT 기본값) → 재입장 이후 이력만
      // - 최초 요청 / rejected 재요청: 전체 joined_at 갱신 (새 시작)
      if (!(roomStatus === 'closed' || roomStatus === 'request_cancelled')) {
        await client.query(
          `UPDATE room_members SET joined_at=NOW() WHERE room_id=$1`,
          [roomId]
        )
      }
      // ↑ closed 방은 위 DO NOTHING INSERT에서 이미 가시성 처리 완료
      await client.query(
        `UPDATE rooms SET status='pending', created_by=$1 WHERE id=$2`,
        [myId, roomId]
      )
      // [FIX Bug1] chat_requests UPSERT — 로그아웃 후 재접속 시 pending 복원을 위해 필요
      const { rows: crExist } = await client.query(
        `SELECT id, status FROM chat_requests WHERE requester_id=$1 AND target_id=$2 ORDER BY created_at DESC LIMIT 1`,
        [myId, targetId]
      )
      if (crExist.length) {
        await client.query(
          `UPDATE chat_requests SET status='pending', created_at=NOW(), responded_at=NULL WHERE id=$1`,
          [crExist[0].id]
        )
      } else {
        await client.query(
          `INSERT INTO chat_requests (requester_id, target_id) VALUES ($1,$2)`,
          [myId, targetId]
        )
      }
      } // end else (no counter-request)

    } else if (action === 'accept') {
      newStatus = 'active'
      wsStatus  = 'active'
      systemMsgContent = `${myName}님이 1:1 대화 요청을 수락했습니다.`
      // joined_at 갱신 → 수락 시점부터 메시지 보임
      await client.query(
        `UPDATE room_members SET joined_at=NOW() WHERE room_id=$1`,
        [roomId]
      )
      await client.query(
        `UPDATE rooms SET status=NULL, created_by=NULL WHERE id=$1`, [roomId]
      )
      // [FIX Bug1] chat_requests도 accepted로 업데이트
      await client.query(
        `UPDATE chat_requests SET status='accepted', responded_at=NOW()
          WHERE requester_id=$1 AND target_id=$2 AND status='pending'`,
        [targetId, myId]
      ).catch(() => {})

    } else if (action === 'reject') {
      newStatus = 'rejected'
      wsStatus  = 'rejected'
      systemMsgContent = `${myName}님이 요청을 거절했습니다.`
      await client.query(
        `UPDATE rooms SET status='rejected' WHERE id=$1`, [roomId]
      )
      // [FIX Bug1] chat_requests도 rejected로 업데이트
      await client.query(
        `UPDATE chat_requests SET status='rejected', responded_at=NOW()
          WHERE requester_id=$1 AND target_id=$2 AND status='pending'`,
        [targetId, myId]
      ).catch(() => {})
    }

    // ── 3. 시스템 메시지 저장 ──
    const { rows: sysMsg } = await client.query(
      `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
       VALUES ($1,$2,$3,'system',$4)
       RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                 sender_name AS "senderName", msg_type AS type,
                 content, created_at AS "createdAt"`,
      [roomId, myId, myName, systemMsgContent]
    )

    // ── 4. 방 전체 정보 조회 ──
    const { rows: fullRoom } = await client.query(
      `SELECT r.*,
              ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
       FROM rooms r WHERE r.id=$1`, [roomId]
    )
    const room = fullRoom[0] || { id: roomId }

    await client.query('COMMIT')

    // ── 5. 시스템 메시지 broadcast ──
    if (sysMsg.length) {
      await broadcast(roomId, { type: 'message', message: sysMsg[0] })
    }

    // ── 6. direct_status_changed WS — 양측 모두에게 ──
    // [개선] requesterRole 필드 추가 → 클라이언트가 역할 추론 불필요
    const payload = {
      type:          'direct_status_changed',
      roomId,
      status:        wsStatus,      // pending | active | rejected
      actorId:       myId,
      actorName:     myName,
      room:          { ...room, status: wsStatus },
      isNew,
    }

    // 나(요청자/수락자/거절자) — sender 역할
    sendToUser(myId, {
      ...payload,
      myStatus:      newStatus,       // 내 화면용 status
      requesterRole: action === 'request' ? 'sender' : (action === 'accept' || action === 'reject' ? 'receiver' : 'sender'),
    })
    // 상대방 — receiver 역할
    const targetStatus =
      wsStatus === 'pending'  ? 'pending' :
      wsStatus === 'active'   ? 'active'  :
      wsStatus === 'rejected' ? 'rejected' : wsStatus

    sendToUser(targetId, {
      ...payload,
      myStatus:      targetStatus,
      requesterRole: action === 'request' ? 'receiver' : (action === 'accept' || action === 'reject' ? 'sender' : 'receiver'),
    })

    // [개선] direct_request 이중 발송 제거 — direct_status_changed 단일 이벤트로 통일
    // B(수신자)는 direct_status_changed(pending) 수신 시 대화창 오픈 + OS 알림 처리

    // [NEW] B(수신자) 오프라인(앱 종료) 시 FCM 알림 발송
    // WS 미연결 상태면 direct_status_changed 를 못 받으므로 FCM으로 보완
    if (action === 'request') {
      const { rows: targetInfo } = await query(
        `SELECT u.username, t.tenant_name FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1`,
        [targetId]
      )
      const tName = targetInfo[0]?.tenant_name || ''
      sendPush(targetId, {
        title:  `${myName}님이 대화를 요청했습니다`,
        body:   `${myName}${tName ? ` (${tName})` : ''}님이 1:1 대화를 시작했습니다.`,
        tag:    `direct-req-${roomId}`,
        url:    '/chat',
        type:   'call',
        roomId: roomId,
        isGroup: 'false',
      }).catch(() => {})
    }

    res.json({ ok: true, roomId, room: { ...room, status: newStatus } })
  } catch (e) {
    await client.query('ROLLBACK')
    log.error('[direct/request]', e.message)
    res.status(500).json({ error: '서버 오류' })
  } finally { client.release() }
})

// POST /api/rooms/direct
app.post('/api/rooms/direct', auth, async (req, res) => {
  // 비회원은 1:1 채팅 먼저 시작 불가 (초대받은 채팅방에서만 대화 가능)
  if (await isNonMember(req.user.id))
    return res.status(403).json({ error: '비회원은 채팅을 먼저 시작할 수 없습니다. 초대를 통해 대화하세요.' })
  const { targetUserId } = req.body;
  // 자기 자신과 채팅 방지
  if (!targetUserId || targetUserId === req.user.id)
    return res.status(400).json({ error: '대화 상대를 올바르게 선택하세요' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // [FEATURE] 차단 여부 확인 — 상대방이 나를 차단했으면 blocked 응답
    const { rows: blockRows } = await client.query(
      `SELECT id FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2 LIMIT 1`,
      [targetUserId, req.user.id]
    );
    if (blockRows.length) {
      await client.query('ROLLBACK');
      // 차단된 사실을 노출하지 않고 일반 오류처럼 반환
      return res.status(403).json({ error: '메시지를 전송할 수 없습니다.', code: 'BLOCKED' });
    }

    // // [FIX] 기존 방 체크: A 또는 B가 멤버이거나 방+메시지만 남은 경우 모두 포함
    // 대화 이력 보존: 방/메시지 삭제 없이 기존 방에 재입장
    const { rows: existing } = await client.query(
      `SELECT r.id, r.status AS room_status FROM rooms r
       WHERE r.type='direct'
         AND (
           (
             EXISTS(SELECT 1 FROM room_members rm1 WHERE rm1.room_id=r.id AND rm1.user_id=$1)
             AND EXISTS(SELECT 1 FROM room_members rm2 WHERE rm2.room_id=r.id AND rm2.user_id=$2)
           )
           OR (
             r.status='closed'
             AND EXISTS(SELECT 1 FROM messages m WHERE m.room_id=r.id AND m.sender_id=$1)
             AND EXISTS(SELECT 1 FROM messages m WHERE m.room_id=r.id AND m.sender_id=$2)
           )
         )
       ORDER BY r.id DESC LIMIT 1`,
      [req.user.id, targetUserId]
    );
    if (existing.length) {
      const roomId = existing[0].id
      const isClosed = existing[0].room_status === 'closed'
      const { rows: members } = await client.query(
        'SELECT user_id FROM room_members WHERE room_id=$1', [roomId]
      )
      const memberIds = members.map(m => m.user_id)
      const aPresent = memberIds.includes(req.user.id)
      const bPresent = memberIds.includes(targetUserId)

      if (aPresent && bPresent && !isClosed) {
        // 두 명 모두 있으면 기존 방 그대로 반환 (pending 상태)
        await client.query('COMMIT')
        const { rows } = await query(
          `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
           FROM rooms r WHERE r.id=$1`, [roomId]
        )
        return res.json(rows[0])
      }

      // [FIX] 한 명 이상 나간 상태 → 방/메시지 유지하고 재입장 처리
      const actorNameClean = cleanDisplayName(req.user.displayName, req.user.username)

      // A(요청자) 멤버 재추가
      if (!aPresent) {
        await client.query(
          'INSERT INTO room_members (room_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [roomId, req.user.id]
        )
      }
      // B(수신자) 멤버 재추가
      if (!bPresent) {
        await client.query(
          'INSERT INTO room_members (room_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [roomId, targetUserId]
        )
      }
      // pending 상태 복원: created_by = 요청자 A, status 초기화 (closed → NULL)
      await client.query('UPDATE rooms SET created_by=$1, status=NULL WHERE id=$2', [req.user.id, roomId])

      // 재요청 시스템 메시지 INSERT
      const { rows: sysMsg } = await client.query(
        `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
         VALUES ($1,$2,$3,'system',$4)
         RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                   sender_name AS "senderName", msg_type AS "type",
                   content, created_at AS "createdAt"`,
        [roomId, req.user.id, actorNameClean, `${actorNameClean}님이 1:1 대화를 다시 요청했습니다.`]
      )
      await client.query('COMMIT')

      const { rows: fullRoom } = await query(
        `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
         FROM rooms r WHERE r.id=$1`, [roomId]
      )
      const roomData = fullRoom[0] || { id: roomId }

      // 재요청 메시지 broadcast
      if (sysMsg.length) {
        await broadcast(roomId, { type: 'message', message: sysMsg[0] })
      }

      // B에게 새 요청 알림 (기존 방 재활성화)
      sendToUser(targetUserId, {
        type: 'room_created',
        room: { ...roomData, status: 'pending', requesterName: actorNameClean },
        requesterName: actorNameClean,
        isNewRequest: true,
      })
      // A에게 pending_sent 상태로 대화창 오픈
      const roomForA = { ...roomData, status: 'pending_sent' }
      sendToUser(req.user.id, {
        type: 'room_created',
        room: roomForA,
        isNewRequest: false,
      })
      return res.json(roomForA)
    }
    const { rows: tUser } = await client.query(
      `SELECT u.username, u.tenant_id FROM users u JOIN tenants t ON t.id=u.tenant_id
       WHERE u.id=$1 AND u.is_active=TRUE
         AND t.is_active=TRUE
         AND (t.member_type = 1 OR u.is_approved = TRUE)
         AND (
           u.tenant_id=$2
           OR (
             u.is_external_visible=TRUE
             AND (t.is_external_visible=TRUE OR t.member_type=9)
           )
         )`,
      [targetUserId, req.user.tenantId]);
    if (!tUser.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: '대화 상대를 찾을 수 없습니다.' });
    }

    // ── DB 접근 정책 체크 ─────────────────────────────────────
    const { rows: myTypeRows } = await client.query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [req.user.id]
    )
    const myType  = Number(myTypeRows[0]?.member_type ?? 1)
    const tgtType = Number(tUser[0].member_type ?? 1)
    const policy  = getPolicy(myType, tgtType)
    if (!policy.allow_direct) {
      await client.query('ROLLBACK')
      return res.status(403).json({ error: '해당 회원 그룹과 1:1 채팅이 허용되지 않습니다.' })
    }
    const { rows: rRows } = await client.query(
      `INSERT INTO rooms (name,type,scope,created_by) VALUES ($1,'direct','direct',$2) RETURNING *`,
      [tUser[0]?.username || '알수없음', req.user.id]
    );
    const room = rRows[0];
    await client.query(`INSERT INTO room_members (room_id,user_id) VALUES ($1,$2),($1,$3)`,
      [room.id, req.user.id, targetUserId]);

    await client.query('COMMIT');
    room.members = [req.user.id, targetUserId];

    const actorName = cleanDisplayName(req.user.displayName, req.user.username);
    const isExternal = tUser[0].tenant_id !== req.user.tenantId;

    const { rows: fullRoom } = await query(
      `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
       FROM rooms r WHERE r.id=$1`, [room.id]
    );

    if (isExternal) {
      // 외부 테넌트: 방 생성만 — HTTP 응답으로만 전달 (WS 미발송 → 중복 방지)
      // ChatPage에서 이미 addRoom+openWindow 처리하므로 WS room_created 불필요
    } else {
      // 같은 테넌트(사내): 즉시 채팅 시작 — 시스템 메시지 + B에게 WS 발송
      const { rows: sysMsgRows } = await query(
        `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
         VALUES ($1, $2, $3, 'system', $4)
         RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                   sender_name AS "senderName", msg_type AS "type",
                   content, created_at AS "createdAt"`,
        [room.id, req.user.id, actorName, `${actorName}님이 1:1 대화를 요청했습니다.`]
      );
      // B(수신자): pending 상태로 추가
      sendToUser(targetUserId, {
        type: 'room_created',
        room: fullRoom[0] || room,
        requesterName: actorName,
        isNewRequest: true,
      });
      // A(요청자): room_created
      const roomForA = { ...(fullRoom[0] || room), status: 'pending_sent' }
      sendToUser(req.user.id, {
        type: 'room_created',
        room: roomForA,
        isNewRequest: false,
      });
      // 시스템 메시지 broadcast
      if (sysMsgRows.length) {
        await broadcast(room.id, { type: 'message', message: sysMsgRows[0] });
      }
    }

    res.json(fullRoom[0] || room);
  } catch (e) {
    await client.query('ROLLBACK');
    log.error('[direct room]', e); res.status(500).json({ error:'서버 오류' });
  } finally { client.release(); }
});


// ─────────────────────────────────────────────────────────────
// 1:1 채팅 요청 (외부 테넌트 간 수락/거절/차단)
// ─────────────────────────────────────────────────────────────

// 특정 userId에게 WS 메시지 전송 헬퍼
function sendToUser(userId, data) {
  let delivered = false
  const _s = JSON.stringify(data)
  // [PERF] 역방향 Map O(1) — 전체 탐색 없음
  const wsSet = onlineByUser.get(String(userId))
  if (wsSet?.size) {
    wsSet.forEach(ws => {
      if (ws.readyState === WebSocket.OPEN) { ws.send(_s); delivered = true }
    })
    return delivered
  }
  // 폴백 — 역방향 Map 미등록 시
  wss.clients.forEach(c => {
    if (c.readyState !== WebSocket.OPEN) return
    const s = sessions.get(c)
    if (s?.userId === userId) { c.send(_s); delivered = true }
  })
  return delivered
}

// [NEW 2026-06-25] 특정 기기 제외하고 같은 유저의 다른 기기들에만 전송 (뺏기 통지용)
function sendToUserExceptDevice(userId, exceptDeviceId, data) {
  const _s = JSON.stringify(data)
  const wsSet = onlineByUser.get(String(userId))
  if (!wsSet?.size) return false
  let delivered = false
  wsSet.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN && ws._deviceId !== exceptDeviceId) {
      ws.send(_s); delivered = true
    }
  })
  return delivered
}

// [NEW 2026-06-25] LiveKit 참가자 강제 퇴장 (뺏기 시 이전 기기의 미디어 세션 종료)
async function lkRemoveParticipant(roomName, identity) {
  try {
    const sdk = await import('livekit-server-sdk')
    const RoomServiceClient = sdk.RoomServiceClient
    const host = `http://${process.env.LIVEKIT_HOST || 'talk-livekit'}:${process.env.LIVEKIT_PORT || 7880}`
    const svc = new RoomServiceClient(host, process.env.LIVEKIT_API_KEY || 'talk_key', process.env.LIVEKIT_API_SECRET || 'talk_secret_2026')
    await svc.removeParticipant(roomName, String(identity))
    return true
  } catch (e) {
    try { log.debug('[lkRemoveParticipant]', roomName, identity, e?.message) } catch {}
    return false
  }
}

// POST /api/direct-requests — 1:1 채팅 요청 전송
app.post('/api/direct-requests', auth, async (req, res) => {
  const { targetUserId } = req.body
  if (!targetUserId) return res.status(400).json({ error: '대상 사용자를 지정하세요' })
  if (targetUserId === req.user.id) return res.status(400).json({ error: '자신에게 요청할 수 없습니다' })

  // 같은 테넌트면 즉시 방 생성 (요청 불필요)
  const { rows: tRows } = await query('SELECT tenant_id FROM users WHERE id=$1', [targetUserId])
  if (!tRows.length) return res.status(404).json({ error: '사용자를 찾을 수 없습니다' })
  if (tRows[0].tenant_id === req.user.tenantId)
    return res.status(400).json({ error: '같은 조직 구성원에게는 요청 없이 채팅을 시작할 수 있습니다', code: 'SAME_TENANT' })

  // 차단 여부 확인
  const { rows: blk } = await query(
    'SELECT id FROM user_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)',
    [req.user.id, targetUserId]
  )
  if (blk.length) return res.status(403).json({ error: '메시지를 전송할 수 없습니다.', code: 'BLOCKED' })

  try {
    // 이미 수락된 방이 있으면 바로 반환 (closed 방은 제외 — 재요청 시 중복 방 생성 방지)
    const { rows: existing } = await query(
      `SELECT r.id FROM rooms r
       WHERE r.type='direct'
         AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$1)
         AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$2)
         AND (SELECT COUNT(*) FROM room_members rm WHERE rm.room_id=r.id)=2 LIMIT 1`,
      [req.user.id, targetUserId]
    )
    if (existing.length) {
      const { rows } = await query(
        `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
         FROM rooms r WHERE r.id=$1`, [existing[0].id]
      )
      return res.json({ type: 'existing_room', room: rows[0] })
    }

    // [Fix] 발신자가 users 테이블에 실제로 존재하는지 확인 (FK 위반 방지)
    // 관리자 계정 또는 삭제된 사용자의 경우 users 테이블에 없을 수 있음
    const { rows: senderCheck } = await query(
      `SELECT id FROM users WHERE id=$1 LIMIT 1`, [req.user.id]
    )
    if (!senderCheck.length) {
      return res.status(403).json({ error: '유효하지 않은 사용자입니다.', code: 'INVALID_USER' })
    }

    // 기존 요청 확인 (pending 재전송 방지)
    const { rows: prev } = await query(
      `SELECT id, status FROM chat_requests WHERE requester_id=$1 AND target_id=$2`,
      [req.user.id, targetUserId]
    )
    if (prev.length) {
      if (prev[0].status === 'pending') return res.status(200).json({ type: 'pending', message: '이미 요청을 보냈습니다. 상대방의 응답을 기다려주세요.' })
      // 거절됐었으면 재요청 허용 (status 초기화)
      await query(
        `UPDATE chat_requests SET status='pending', created_at=NOW(), responded_at=NULL WHERE id=$1`,
        [prev[0].id]
      )
    } else {
      await query(
        `INSERT INTO chat_requests (requester_id, target_id) VALUES ($1,$2)`,
        [req.user.id, targetUserId]
      )
    }

    // 대상에게 WS 알림
    const { rows: me } = await query(
      `SELECT u.username, t.tenant_name FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1`,
      [req.user.id]
    )
    const requesterName   = me[0]?.username || req.user.username
    const requesterTenant = me[0]?.tenant_name || ''

    const wsDelivered = sendToUser(targetUserId, {
      type: 'direct_request',
      request: {
        requesterId:     req.user.id,
        requesterName,
        requesterTenant,
      }
    })

    // 비활성 브라우저(WS 미연결)이면 Web Push OS 알림 발송
    if (!wsDelivered) {
      sendPush(targetUserId, {
        title: `${requesterName}님의 1:1 채팅 요청`,
        body:  `${requesterName}${requesterTenant ? ` (${requesterTenant})` : ''}님이 1:1 대화를 요청했습니다.`,
        icon:  '/assettalk_icon.png',
        tag:   'direct_request',
        url:   '/chat',
      }).catch(() => {})
    }

    res.json({ message: '1:1 채팅 요청을 보냈습니다.' })
  } catch (e) {
    log.error('[direct-requests/send]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})


// GET /api/direct-requests/pending — 내가 받은 미응답 요청 목록 (requester 기준 중복 제거)
// [FIX Bug1] chat_requests + rooms.status='pending' 두 경로 모두 조회 → UNION으로 합산
app.get('/api/direct-requests/pending', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT DISTINCT ON (requester_id) requester_id, requester_name, requester_tenant
       FROM (
         -- 경로1: chat_requests 기반 (구 API, system_request WS 흐름)
         SELECT cr.requester_id, u.username AS requester_name, t.tenant_name AS requester_tenant,
                cr.created_at
           FROM chat_requests cr
           JOIN users u   ON u.id  = cr.requester_id
           JOIN tenants t ON t.id  = u.tenant_id
          WHERE cr.target_id = $1 AND cr.status = 'pending'
         UNION
         -- 경로2: rooms.status='pending' 기반 (신규 /api/direct/request 흐름)
         SELECT rm2.user_id AS requester_id,
                u2.username AS requester_name,
                t2.tenant_name AS requester_tenant,
                r.created_at
           FROM rooms r
           JOIN room_members rm  ON rm.room_id  = r.id AND rm.user_id  = $1
           JOIN room_members rm2 ON rm2.room_id = r.id AND rm2.user_id != $1
           JOIN users u2   ON u2.id  = rm2.user_id
           JOIN tenants t2 ON t2.id  = u2.tenant_id
          WHERE r.type = 'direct'
            AND r.status IN ('pending','pending_sent')  -- 기존 pending_sent 하위 호환
            AND r.created_by = rm2.user_id
       ) combined
       ORDER BY requester_id, created_at DESC`,
      [req.user.id]
    )
    res.json(rows.map(r => ({
      requesterId:     r.requester_id,
      requesterName:   r.requester_name,
      requesterTenant: r.requester_tenant,
    })))
  } catch (e) {
    log.error('[direct-requests/pending]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// GET /api/direct-requests/with/:userId — 특정 유저와의 요청 기록 조회 (DirectSettingsModal)
app.get('/api/direct-requests/with/:userId', auth, async (req, res) => {
  const { userId } = req.params
  if (!userId) return res.status(400).json({ error: '사용자를 지정하세요' })
  try {
    const { rows } = await query(
      `SELECT
         cr.id,
         cr.requester_id   AS "requesterId",
         cr.target_id      AS "targetId",
         cr.status,
         cr.created_at     AS "createdAt",
         cr.responded_at   AS "respondedAt",
         u_req.username    AS "requesterName",
         t_req.tenant_name AS "requesterTenant",
         u_tgt.username    AS "targetName",
         t_tgt.tenant_name AS "targetTenant"
       FROM chat_requests cr
       JOIN users u_req   ON u_req.id  = cr.requester_id
       JOIN tenants t_req ON t_req.id  = u_req.tenant_id
       JOIN users u_tgt   ON u_tgt.id  = cr.target_id
       JOIN tenants t_tgt ON t_tgt.id  = u_tgt.tenant_id
       WHERE (cr.requester_id = $1 AND cr.target_id = $2)
          OR (cr.requester_id = $2 AND cr.target_id = $1)
       ORDER BY cr.created_at DESC`,
      [req.user.id, userId]
    )
    res.json(rows)
  } catch (e) {
    log.error('[direct-requests/with]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// PUT /api/direct-requests/respond — 수락 / 거절 / 차단
app.put('/api/direct-requests/respond', auth, async (req, res) => {
  const { requesterId, action } = req.body   // action: 'accept' | 'reject' | 'block'
  if (!requesterId || !['accept','reject','block'].includes(action))
    return res.status(400).json({ error: '잘못된 요청입니다' })

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const { rows } = await client.query(
      `SELECT id, status FROM chat_requests WHERE requester_id=$1 AND target_id=$2 ORDER BY created_at DESC LIMIT 1`,
      [requesterId, req.user.id]
    )
    if (!rows.length) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: '요청을 찾을 수 없습니다', code: 'NOT_FOUND' })
    }
    const reqId = rows[0].id

    // [Fix] 취소된 요청을 B가 수락하려는 경우 — 방을 열되 취소 안내 표시
    if (rows[0].status === 'cancelled') {
      await client.query('ROLLBACK')
      // A와 B 사이의 기존 방 조회 (멤버 없어도 rooms 레코드는 남아 있음)
      const { rows: cancelledRoom } = await query(
        `SELECT r.id FROM rooms r
         WHERE r.type='direct'
           AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$1)
           AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$2)
         LIMIT 1`,
        [requesterId, req.user.id]
      )
      let roomId
      if (cancelledRoom.length) {
        // 기존 방 재활성화 — 두 멤버 복원
        roomId = cancelledRoom[0].id
        await query(
          `INSERT INTO room_members (room_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`,
          [roomId, requesterId, req.user.id]
        )
      } else {
        // 방이 없으면 새로 생성
        const { rows: requesterInfo } = await query(
          `SELECT username FROM users WHERE id=$1`, [requesterId]
        )
        const { rows: newRoom } = await query(
          `INSERT INTO rooms (name,type,scope) VALUES ($1,'direct','direct') RETURNING id`,
          [requesterInfo[0]?.username || '알수없음']
        )
        roomId = newRoom[0].id
        await query(
          `INSERT INTO room_members (room_id, user_id) VALUES ($1,$2),($1,$3)`,
          [roomId, requesterId, req.user.id]
        )
      }
      // 취소 안내 시스템 메시지 삽입
      const { rows: cancelMsg } = await query(
        `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
         VALUES ($1,$2,$3,'system','상대방이 채팅 요청을 취소했습니다. 대화를 원하시면 새로 요청해 주세요.')
         RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                   sender_name AS "senderName", msg_type AS "type",
                   content, created_at AS "createdAt"`,
        [roomId, req.user.id, req.user.username]
      )
      // 시스템 메시지 broadcast
      if (cancelMsg.length) {
        await broadcast(roomId, { type: 'message', message: cancelMsg[0] })
      }
      // 방을 request_cancelled 상태로 반환 (클라이언트가 수락요청배너 표시)
      const { rows: fullRoom } = await query(
        `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
         FROM rooms r WHERE r.id=$1`, [roomId]
      )
      // B에게 방 오픈 알림 (request_cancelled 상태)
      sendToUser(req.user.id, {
        type: 'room_created',
        room: { ...(fullRoom[0] || { id: roomId }), status: 'request_cancelled' },
        isNewRequest: false,
      })
      return res.json({
        cancelled: true,
        room: { ...(fullRoom[0] || { id: roomId }), status: 'request_cancelled' },
        message: '요청이 취소된 상태입니다',
      })
    }

    if (rows[0].status !== 'pending') {
      return res.status(409).json({ error: `이미 처리된 요청입니다 (${rows[0].status})`, code: 'ALREADY_PROCESSED' })
    }

    if (action === 'block') {
      // 차단 → user_blocks에 저장 + 요청 blocked 처리
      await client.query(
        `INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [req.user.id, requesterId]
      )
      await client.query(
        `UPDATE chat_requests SET status='blocked', responded_at=NOW() WHERE id=$1`, [reqId]
      )
      await client.query('COMMIT')
      sendToUser(requesterId, { type: 'direct_request_result', action: 'blocked', targetId: req.user.id })
      return res.json({ message: '차단 처리되었습니다' })
    }

    if (action === 'reject') {
      await client.query(
        `UPDATE chat_requests SET status='rejected', responded_at=NOW() WHERE id=$1`, [reqId]
      )
      await client.query('COMMIT')
      const { rows: me } = await query(
        `SELECT u.username, u.alias_seq FROM users u WHERE u.id=$1`, [req.user.id]
      )
      const rejectorName = me[0] ? userDisplayName(me[0].username, me[0].alias_seq||0) : '상대방'
      sendToUser(requesterId, {
        type: 'direct_request_result',
        action: 'rejected',
        targetId: req.user.id,
        targetName: rejectorName,
      })
      return res.json({ message: '요청을 거절했습니다' })
    }

    // accept — 기존 방 있으면 재사용, 없으면 생성 (closed 방은 제외 — 재요청 시 새 방 생성)
    const { rows: existRoom } = await client.query(
      `SELECT r.id FROM rooms r
       WHERE r.type='direct'
         AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$1)
         AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$2)
         AND (SELECT COUNT(*) FROM room_members rm WHERE rm.room_id=r.id)=2 LIMIT 1`,
      [req.user.id, requesterId]
    )

    let roomId
    if (existRoom.length) {
      roomId = existRoom[0].id
      // 중복 수락 — 모든 pending 요청만 accepted 처리 후 기존 방 반환
      await client.query(
        `UPDATE chat_requests SET status='accepted', responded_at=NOW()
          WHERE requester_id=$1 AND target_id=$2 AND status='pending'`,
        [requesterId, req.user.id]
      )
      await client.query('COMMIT')
    } else {
      const { rows: reqUser } = await client.query(
        'SELECT username FROM users WHERE id=$1', [requesterId]
      )
      const { rows: rRows } = await client.query(
        `INSERT INTO rooms (name,type,scope) VALUES ($1,'direct','direct') RETURNING *`,
        [reqUser[0]?.username || '알수없음']
      )
      const room = rRows[0]
      roomId = room.id
      await client.query(
        `INSERT INTO room_members (room_id,user_id) VALUES ($1,$2),($1,$3)`,
        [room.id, req.user.id, requesterId]
      )
      await client.query(
        `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
         SELECT $1,$2,$3,'system',$4
         WHERE NOT EXISTS (
           SELECT 1 FROM messages
            WHERE room_id=$1 AND msg_type='system' AND content=$4
         )`,
        [room.id, req.user.id, req.user.username, `대화방이 생성되었습니다.`]
      )
      await client.query(
        `UPDATE chat_requests SET status='accepted', responded_at=NOW()
          WHERE requester_id=$1 AND target_id=$2 AND status='pending'`,
        [requesterId, req.user.id]
      )
      await client.query('COMMIT')
    }

    const { rows: fullRoom } = await query(
      `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
       FROM rooms r WHERE r.id=$1`, [roomId]
    )

    // 요청자에게 수락 + 방 정보 전송
    sendToUser(requesterId, {
      type: 'direct_request_result',
      action: 'accepted',
      targetId: req.user.id,
      targetName: req.user.username,
      room: fullRoom[0],
    })
    // 수락자 본인에게도 방 전송
    sendToUser(req.user.id, {
      type: 'direct_request_result',
      action: 'accepted_self',
      room: fullRoom[0],
    })

    res.json({ message: '채팅 요청을 수락했습니다', room: fullRoom[0] })
  } catch (e) {
    await client.query('ROLLBACK')
    log.error('[direct-requests/respond]', e)
    res.status(500).json({ error: '서버 오류' })
  } finally { client.release() }
})

// ══════════════════════════════════════════════════════════════
// 비회원 이메일 초대 링크 API
// ══════════════════════════════════════════════════════════════

// POST /api/external-invite — 파트너 초대(이메일) OR 1회용 링크 생성
// [v3 2026-04-28] ERP 회원만 가능 — 파트너/1회성은 외부 초대 X
app.post('/api/external-invite', auth, async (req, res) => {
  if (!await canInviteExternal(req.user.id))
    return res.status(403).json({ error: '외부 초대는 회원사 직원만 가능합니다.' })

  // [FIX 2026-04-30 v24] 이메일 대소문자 무시
  const { roomId, message: customMsg, guestLink, expire } = req.body
  const email = normalizeEmail(req.body.email)

  // ── 1회용 링크 생성 (이메일 없이) ──
  if (guestLink) {
    const expireHours = expire === '24h' ? 24 : expire === '7d' ? 168 : 72
    const baseUrl = process.env.APP_BASE_URL || (process.env.CLIENT_URL || `${req.protocol}://${req.get('host')}`).replace(/\/talk\/?$/, '')
    // 임시 이메일로 링크 생성 (수신자 이메일 없음)
    const { rows: inv } = await query(
      `INSERT INTO external_invites (room_id, inviter_id, invitee_email, expires_at, invite_type)
       VALUES ($1, $2, $3, NOW() + $4::interval, 'guest') RETURNING id, token`,
      [roomId || null, req.user.id, `guest_${Date.now()}@oneuse.talk`, `${expireHours} hours`]
    )
    return res.json({ ok: true, inviteUrl: `${baseUrl}/talk/invite/${inv[0].token}` })
  }

  if (!email) return res.status(400).json({ error: '이메일을 입력하세요.' })

  // 이미 ERP 가입자인지 확인
  const { rows: existing } = await query(
    `SELECT u.id, t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id
     WHERE u.email=$1 AND u.is_active=TRUE LIMIT 1`, [email]
  )
  if (existing.length && Number(existing[0].member_type) !== 9) {
    return res.status(409).json({ error: 'ERP 가입 회원입니다. 일반 초대를 사용하세요.', isErpMember: true, userId: existing[0].id })
  }

  // 초대 링크 생성
  const { rows: inv } = await query(
    `INSERT INTO external_invites (room_id, inviter_id, invitee_email, invite_type)
     VALUES ($1, $2, $3, 'partner') RETURNING id, token`,
    [roomId || null, req.user.id, email]
  )
  const token = inv[0].token
  const baseUrl = process.env.APP_BASE_URL || (process.env.CLIENT_URL || `${req.protocol}://${req.get('host')}`).replace(/\/talk\/?$/, '')
  const inviteUrl = `${baseUrl}/talk/invite/${token}`

  // 초대자 정보
  const { rows: inviter } = await query(
    `SELECT u.username, t.tenant_name FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1`,
    [req.user.id]
  )
  const inviterName = inviter[0]?.username || '담당자'
  const inviterTenant = inviter[0]?.tenant_name || ''

  // 방 이름
  let roomName = '채팅'
  if (roomId) {
    const { rows: rm } = await query(`SELECT name FROM rooms WHERE id=$1`, [roomId])
    if (rm.length) roomName = rm[0].name
  }

  // 이메일 발송
  const inviteCustomMsg = customMsg
    ? ML.callout(`"${customMsg}"`, 'info')
    : ''
  await sendMail({
    to: email,
    subject: `[${inviterTenant}] ${inviterName}님이 채팅에 초대했습니다`,
    html: ML.shell({
      subject: '채팅에 초대되었습니다',
      preheader: `${inviterName}님이 assetTalk 채팅에 초대했어요. 링크 유효기간은 72시간입니다.`,
      body:
        ML.badge('새 초대') +
        ML.title('채팅에 초대되었습니다') +
        ML.intro(`<strong style="color:#0f172a;">${inviterName}</strong>님 <span style="color:#64748b;">(${inviterTenant})</span>이 <strong style="color:#0f172a;">"${roomName}"</strong> 채팅에 초대했습니다.`) +
        inviteCustomMsg +
        ML.callout('별도 회원가입 없이 <strong>아래 버튼 한 번</strong>으로 바로 참여할 수 있어요.', 'info') +
        ML.button('채팅 참여하기 →', inviteUrl) +
        ML.rawHtml(`<p style="margin:0;font-size:12px;line-height:1.6;color:#94a3b8;">버튼이 동작하지 않으면 아래 주소를 복사해 브라우저에 붙여넣어 주세요.<br><a href="${inviteUrl}" style="color:#5a5a8d;text-decoration:underline;word-break:break-all;">${inviteUrl}</a></p>`, 16) +
        ML.meta([
          ['링크 유효기간', '72시간'],
          ['발송 안내',    '본 메일은 발신 전용입니다'],
          ['공개 범위',    `참여 시 귀하의 닉네임과 소속이 초대 기업(${inviterTenant}) 직원 전체에게 공개됩니다`],
        ]),
    }),
  }).catch(e => log.warn('[external-invite] 메일 발송 실패:', e.message))

  res.json({ ok: true, token, inviteUrl })
})

// GET /api/external-invites/pending — 내가 보낸 파트너 초대 중 미가입 목록
app.get('/api/external-invites/pending', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT ei.id, ei.invitee_email, ei.status, ei.invite_type,
              ei.created_at, ei.expires_at, ei.used_at,
              CASE WHEN ei.expires_at < NOW() THEN TRUE ELSE FALSE END AS is_expired
       FROM external_invites ei
       WHERE ei.inviter_id = $1
         AND ei.invite_type = 'partner'
         AND ei.status = 'pending'
       ORDER BY ei.created_at DESC`,
      [req.user.id]
    )
    res.json(rows.map(r => ({
      id:           r.id,
      email:        r.invitee_email,
      status:       r.is_expired ? 'expired' : 'pending',
      inviteType:   r.invite_type,
      createdAt:    r.created_at,
      expiresAt:    r.expires_at,
      isExpired:    r.is_expired,
    })))
  } catch (e) {
    log.error('[external-invites/pending]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// DELETE /api/partners/:partnerId — 파트너 해제 (partner_invites 레코드 삭제)
app.delete('/api/partners/:partnerId', auth, async (req, res) => {
  const { partnerId } = req.params
  const myTenantId = req.user.tenantId
  try {
    // 해당 테넌트-파트너 관계만 삭제 (타 테넌트와의 관계는 유지)
    const { rowCount } = await query(
      `DELETE FROM partner_invites
       WHERE partner_id = $1 AND tenant_id = $2`,
      [partnerId, myTenantId]
    )
    if (rowCount === 0) return res.status(404).json({ error: '파트너 관계를 찾을 수 없습니다.' })
    res.json({ ok: true })
  } catch(e) {
    log.error('[partners/delete]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// [2026-06-12] POST /api/partners/:partnerId/force-leave — 파트너 강제탈퇴
//   내 테넌트(초청사) 기준으로만 처리: ① 내 테넌트 멤버와 공유 중인 채팅방에서 파트너 퇴장
//   ② 내 테넌트의 partner_invites 삭제. 계정(is_active)은 절대 건드리지 않음 —
//   해당 파트너가 타 테넌트에서도 초대된 사용자일 수 있으므로 전역 비활성화 금지.
app.post('/api/partners/:partnerId/force-leave', auth, async (req, res) => {
  const { partnerId } = req.params
  const myTenantId = req.user.tenantId
  try {
    // 권한: 내 테넌트가 이 파트너를 초청한 관계가 있어야 함
    const { rows: rel } = await query(
      `SELECT 1 FROM partner_invites WHERE partner_id=$1 AND tenant_id=$2 LIMIT 1`,
      [partnerId, myTenantId]
    )
    if (!rel.length) return res.status(404).json({ error: '파트너 관계를 찾을 수 없습니다.' })

    // ① 내 테넌트 멤버와 공유 중인 방에서만 파트너 퇴장
    const { rows: sharedRooms } = await query(
      `SELECT DISTINCT rm.room_id
         FROM room_members rm
        WHERE rm.user_id=$1
          AND EXISTS (
            SELECT 1 FROM room_members rm2
              JOIN users u2 ON u2.id=rm2.user_id
             WHERE rm2.room_id=rm.room_id AND u2.tenant_id=$2 AND u2.id<>$1
          )`,
      [partnerId, myTenantId]
    )
    for (const { room_id } of sharedRooms) {
      const { rowCount } = await query(
        'DELETE FROM room_members WHERE room_id=$1 AND user_id=$2', [room_id, partnerId]
      ).catch(() => ({ rowCount: 0 }))
      if (!rowCount) continue
      const { rows: rn } = await query('SELECT name FROM rooms WHERE id=$1', [room_id]).catch(() => ({ rows: [] }))
      const roomName = rn[0]?.name || ''
      // 파트너 본인에게 kicked 알림
      wss.clients.forEach(c => {
        if (c.readyState !== WebSocket.OPEN) return
        const s = sessions.get(c)
        if (s?.userId === partnerId) {
          try { c.send(JSON.stringify({ type: 'kicked', roomId: room_id, roomName, kickerName: req.user.username })) } catch {}
        }
      })
      // 방 전체에 멤버 제거 알림 (멤버 목록 갱신)
      const { rows: after } = await query('SELECT user_id FROM room_members WHERE room_id=$1', [room_id]).catch(() => ({ rows: [] }))
      broadcast(room_id, { type: 'member_removed', roomId: room_id, userId: partnerId, members: after.map(r => r.user_id) })
    }

    // ② 내 테넌트의 파트너 관계만 삭제 (타 테넌트 관계는 유지)
    await query(`DELETE FROM partner_invites WHERE partner_id=$1 AND tenant_id=$2`, [partnerId, myTenantId])

    res.json({ ok: true })
  } catch (e) {
    log.error('[partners/force-leave]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// =========================================================================
// [v3 2026-05-06] ERP 회원 초대 (친구요청 → 수락) 엔드포인트

//
// 모델:
//   - 같은 테넌트 멤버는 자동 표시 (별도 초대 불필요)
//   - 다른 테넌트는 contact_requests 관계가 있어야 표시
//   - 양쪽 협업정책 (group_access_policies + is_external_visible) 통과 필요
//
// 초대 권한:
//   ERP    → 다른 모든 ERP 회원 (양쪽 협업 Y)
//   파트너 → 본인 초청한 ERP 테넌트 멤버만 (partner_invites)
//   1회성  → 권한 없음
// =========================================================================

// ── 헬퍼: 초대 가능 여부 검증 (서버측 권한 체크)
//   초대 발신자 me 가 to_user_id 에게 초대 보낼 자격이 있는지
async function canInviteContact(meId, meMemberType, meTenantId, targetUserId) {
  // 1회성은 초대 불가
  if (Number(meMemberType) === 9) {
    return { ok: false, reason: '1회성 게스트는 초대 권한이 없습니다.' }
  }
  // 자기 자신 차단
  if (meId === targetUserId) {
    return { ok: false, reason: '자기 자신은 초대할 수 없습니다.' }
  }
  // 대상자 조회
  const { rows } = await query(
    `SELECT u.id, u.tenant_id, u.is_active, u.is_approved, u.is_external_visible,
            t.is_active AS t_active, t.is_external_visible AS t_external,
            t.member_type AS target_member_type
       FROM users u JOIN tenants t ON t.id = u.tenant_id
      WHERE u.id = $1 LIMIT 1`,
    [targetUserId]
  )
  if (!rows.length) return { ok: false, reason: '존재하지 않는 사용자입니다.' }
  const t = rows[0]
  if (!t.is_active || !t.t_active) return { ok: false, reason: '비활성 사용자입니다.' }
  if (!t.is_approved) return { ok: false, reason: '미승인 사용자입니다.' }
  if (Number(t.target_member_type) === 9) return { ok: false, reason: '1회성 게스트는 초대 대상이 아닙니다.' }
  // 같은 테넌트는 초대 불필요 (자동 표시)
  if (t.tenant_id === meTenantId) return { ok: false, reason: '같은 테넌트 멤버는 자동 표시됩니다.' }

  // 파트너 (member_type=2) 는 초청 ERP 테넌트 멤버만 가능
  if (Number(meMemberType) === 2) {
    const { rows: pi } = await query(
      `SELECT 1 FROM partner_invites WHERE partner_id = $1 AND tenant_id = $2 LIMIT 1`,
      [meId, t.tenant_id]
    )
    if (!pi.length) return { ok: false, reason: '초청한 ERP 테넌트의 멤버만 초대 가능합니다.' }
    return { ok: true }
  }

  // ERP (member_type=1) 는 양쪽 협업 Y + 정책 통과 필요
  if (!t.t_external || !t.is_external_visible) {
    return { ok: false, reason: '대상 사용자/테넌트의 협업 노출이 비활성입니다.' }
  }
  // group_access_policies 정책 (allow_direct OR allow_group OR allow_note 어느 하나라도 허용)
  const { rows: pol } = await query(
    `SELECT 1 FROM group_access_policies
      WHERE from_type = $1 AND to_type = $2
        AND (allow_direct = TRUE OR allow_group = TRUE OR allow_note = TRUE)
      LIMIT 1`,
    [meMemberType, t.target_member_type]
  )
  if (!pol.length) return { ok: false, reason: '협업 정책상 초대가 허용되지 않습니다.' }
  return { ok: true }
}

// GET /api/contact-requests/invitable
//   초대 가능한 사용자 목록 (모달에서 멀티 선택)
//   - ERP: 다른 ERP 테넌트의 협업 Y 멤버 + 정책 통과 + 미초대
//   - 파트너: 초청 ERP 테넌트의 멤버 + 미초대
app.get('/api/contact-requests/invitable', auth, async (req, res) => {
  try {
    const { rows: myTypeRow } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [req.user.id]
    )
    const myMemberType = Number(myTypeRow[0]?.member_type ?? 1)

    if (myMemberType === 9) {
      return res.status(403).json({ error: '1회성 게스트는 초대 권한이 없습니다.' })
    }

    const q = (req.query.q || '').trim()
    const like = q ? `%${q}%` : null
    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500)

    let sql, params
    // 공통: 이미 초대 관계 있으면 제외 (status별 표시는 클라가 별도 조회)
    const NOT_INVITED_CLAUSE = `
      NOT EXISTS (
        SELECT 1 FROM contact_requests cr
         WHERE (cr.from_user_id = $1 AND cr.to_user_id = u.id)
            OR (cr.to_user_id = $1 AND cr.from_user_id = u.id)
      )`

    if (myMemberType === 2) {
      // [FIX 2026-06-24] 파트너 친구추가 — 초청 "테넌트 전체" → "실제 초대한 멤버(inviter_id)"만.
      //   그룹 멤버추가/쪽지(둘 다 /api/users 파트너 분기=초대자만)와 일치시킴.
      //   partner_invites.inviter_id 누락 대비 accepted contact_requests 도 OR 로 보강(=/api/users 와 동일 기준).
      sql = `
        SELECT u.id, u.username, u.email, u.avatar_base64,
               u.alias_seq, t.member_type,
               t.id AS tenant_id, t.tenant_name,
               EXISTS (
                 SELECT 1 FROM contact_requests cr
                  WHERE ((cr.from_user_id = $1 AND cr.to_user_id = u.id)
                      OR (cr.to_user_id = $1 AND cr.from_user_id = u.id))
                    AND cr.status IN ('accepted','pending')
               ) AS already_added
          FROM users u
          JOIN tenants t ON t.id = u.tenant_id
         WHERE u.id != $1
           AND u.is_approved = TRUE AND u.is_active = TRUE
           AND t.is_active = TRUE
           AND (
             u.id IN (
               SELECT pi.inviter_id FROM partner_invites pi WHERE pi.partner_id = $1
             )
             OR EXISTS (
               SELECT 1 FROM contact_requests cr
                WHERE cr.status = 'accepted'
                  AND ((cr.from_user_id = $1 AND cr.to_user_id = u.id)
                    OR (cr.from_user_id = u.id AND cr.to_user_id = $1))
             )
           )
           ${like ? 'AND (u.username ILIKE $2 OR u.email ILIKE $2 OR t.tenant_name ILIKE $2)' : ''}
         ORDER BY t.tenant_name, u.username
         LIMIT ${limit}`
      params = like ? [req.user.id, like] : [req.user.id]
    } else {
      // ERP — 본인 테넌트(사내) + 타 ERP 테넌트(양쪽 협업 Y + 정책 통과)
      sql = `
        SELECT u.id, u.username, u.email, u.avatar_base64,
               u.alias_seq, t.member_type,
               t.id AS tenant_id, t.tenant_name,
               (
                 EXISTS (
                   SELECT 1 FROM contact_requests cr
                    WHERE ((cr.from_user_id = $1 AND cr.to_user_id = u.id)
                        OR (cr.to_user_id = $1 AND cr.from_user_id = u.id))
                      AND cr.status IN ('accepted','pending')
                 )
                 -- [2026-06-18] 사내(같은 테넌트)는 자동 연락처(주소록 '내부') → 항상 추가완료
                 OR u.tenant_id = $2
               ) AS already_added
          FROM users u
          JOIN tenants t ON t.id = u.tenant_id
         WHERE u.id != $1
           AND u.is_approved = TRUE AND u.is_active = TRUE
           AND t.is_active = TRUE AND t.member_type = 1
           AND (
             -- [2026-06-18] 본인 테넌트(사내) 포함 — 외부노출/정책 조건 없이
             u.tenant_id = $2
             OR (
               -- 타 ERP 테넌트 — 양쪽 협업 Y + 정책 통과
               u.is_external_visible = TRUE
               AND t.is_external_visible = TRUE
               AND EXISTS (
                 SELECT 1 FROM group_access_policies p
                  WHERE p.from_type = $3 AND p.to_type = t.member_type
                    AND (p.allow_direct = TRUE OR p.allow_group = TRUE OR p.allow_note = TRUE)
               )
             )
           )
           ${like ? 'AND (u.username ILIKE $4 OR u.email ILIKE $4 OR t.tenant_name ILIKE $4)' : ''}
         ORDER BY t.tenant_name, u.username
         LIMIT ${limit}`
      params = like
        ? [req.user.id, req.user.tenantId, myMemberType, like]
        : [req.user.id, req.user.tenantId, myMemberType]
    }

    const { rows } = await query(sql, params)
    res.json(rows.map(r => ({
      id: r.id, username: r.username,
      displayName: userDisplayName(r.username, r.alias_seq || 0),
      email: r.email, avatarUrl: r.avatar_base64 || null,
      tenantId: r.tenant_id, tenantName: r.tenant_name,
      memberType: r.member_type || 1,
      accountType: memberTypeToAccountType(r.member_type || 1),
      alreadyAdded: r.already_added === true, // [NEW 2026-06-18] 이미 주소록/초대중 → 클라 '추가완료' 표시
    })))
  } catch (e) {
    log.error('[contact-requests/invitable]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// POST /api/contact-requests/bulk-invite
//   N명 일괄 초대
//   body: { userIds: [...], message?: string }
app.post('/api/contact-requests/bulk-invite', auth, async (req, res) => {
  const userIds = Array.isArray(req.body?.userIds) ? req.body.userIds : []
  const message = (req.body?.message || '').trim() || null
  // [2026-06-12] 주소록 친구추가 = 자동수락. true 면 pending 없이 즉시 accepted 관계 생성.
  const autoAccept = req.body?.autoAccept === true

  if (!userIds.length) return res.status(400).json({ error: 'userIds 배열이 필요합니다.' })
  if (userIds.length > 100) return res.status(400).json({ error: '한 번에 100명 이하로만 초대할 수 있습니다.' })

  try {
    const { rows: myTypeRow } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [req.user.id]
    )
    const myMemberType = Number(myTypeRow[0]?.member_type ?? 1)

    if (myMemberType === 9) {
      return res.status(403).json({ error: '1회성 게스트는 초대 권한이 없습니다.' })
    }

    const successes = []
    const failures = []
    const autoAccepted = [] // 상대도 나에게 초대를 보낸 경우 양방향 자동 매칭

    for (const targetId of userIds) {
      // 권한 체크
      const can = await canInviteContact(req.user.id, myMemberType, req.user.tenantId, targetId)
      if (!can.ok) {
        failures.push({ userId: targetId, reason: can.reason })
        continue
      }

      // 상대가 나에게 이미 보낸 pending 이 있으면 양방향 accepted 로 매칭
      const { rows: reverse } = await query(
        `SELECT id FROM contact_requests
          WHERE from_user_id = $1 AND to_user_id = $2 AND status = 'pending'
          LIMIT 1`,
        [targetId, req.user.id]
      )
      if (reverse.length) {
        // 상대 요청 → accepted
        await query(
          `UPDATE contact_requests SET status='accepted' WHERE id=$1`,
          [reverse[0].id]
        )
        // 내 요청도 accepted 로 INSERT (양방향 정상화)
        await query(
          `INSERT INTO contact_requests (from_user_id, to_user_id, status, message, responded_at)
           VALUES ($1, $2, 'accepted', $3, now())
           ON CONFLICT (from_user_id, to_user_id) DO UPDATE
             SET status='accepted', responded_at=now()`,
          [req.user.id, targetId, message]
        )
        autoAccepted.push(targetId)
        successes.push(targetId)
        continue
      }

      // [2026-06-12] 친구추가(자동수락) — pending 없이 즉시 양방향 accepted.
      //   기존 pending/cancelled/rejected 가 있어도 accepted 로 승격 (WHERE 절 없음).
      if (autoAccept) {
        try {
          await query(
            `INSERT INTO contact_requests (from_user_id, to_user_id, status, message, responded_at)
             VALUES ($1, $2, 'accepted', $3, now())
             ON CONFLICT (from_user_id, to_user_id) DO UPDATE
               SET status='accepted', responded_at=now()`,
            [req.user.id, targetId, message]
          )
          // 역방향도 accepted — 양쪽 주소록 표시 정상화 (accept 핸들러와 동일 패턴)
          await query(
            `INSERT INTO contact_requests (from_user_id, to_user_id, status, responded_at)
             VALUES ($1, $2, 'accepted', now())
             ON CONFLICT (from_user_id, to_user_id) DO UPDATE
               SET status='accepted', responded_at=now()`,
            [targetId, req.user.id]
          )
          autoAccepted.push(targetId)
          successes.push(targetId)
        } catch (e) {
          log.warn('[contact-requests/bulk-invite] auto-accept fail', e.message)
          failures.push({ userId: targetId, reason: '저장 실패' })
        }
        continue
      }

      // 일반 초대 — pending INSERT (또는 cancelled/rejected 였으면 재요청)
      try {
        await query(
          `INSERT INTO contact_requests (from_user_id, to_user_id, status, message)
           VALUES ($1, $2, 'pending', $3)
           ON CONFLICT (from_user_id, to_user_id) DO UPDATE
             SET status = 'pending',
                 message = EXCLUDED.message,
                 created_at = now(),
                 responded_at = NULL
             WHERE contact_requests.status IN ('cancelled', 'rejected')`,
          [req.user.id, targetId, message]
        )
        successes.push(targetId)
      } catch (e) {
        log.warn('[contact-requests/bulk-invite] insert fail', e.message)
        failures.push({ userId: targetId, reason: '저장 실패' })
      }
    }

    res.json({
      ok: true,
      successCount: successes.length,
      autoAcceptedCount: autoAccepted.length,
      failureCount: failures.length,
      successes,
      autoAccepted,
      failures,
    })

    // [v3 2026-05-07] WS broadcast — 받는 사람들에게 실시간 알림
    //   1) pending 신규 초대 → 'contact:request:incoming'
    //   2) 자동 수락된 경우 → 'contact:request:accepted' (양쪽 모두)
    try {
      const senderName = req.user.username || req.user.displayName || ''
      const senderTenantName = req.user.tenantName || ''

      // 1) pending 신규 초대 받은 사용자들에게
      const pendingTargets = successes.filter(uid => !autoAccepted.includes(uid))
      for (const targetId of pendingTargets) {
        // [5e] user_notifications INSERT (배지 카운트 + 알림센터에 표시)
        await insertUserNotification(
          targetId,
          'contact_request_incoming',
          '새 초대 요청',
          `${senderName}${senderTenantName ? ' (' + senderTenantName + ')' : ''}님이 초대를 보냈습니다`,
          { fromUserId: req.user.id, fromUserName: senderName, fromTenantName: senderTenantName, message: message || null }
        )
        // 추가 — 'contact:request:incoming' WS (Sidebar 카드 즉시 갱신용)
        broadcastTo(targetId, {
          type: 'contact:request:incoming',
          fromUserId: req.user.id,
          fromUserName: senderName,
          fromTenantName: senderTenantName,
          message: message || null,
        })
      }

      // 2) 자동 수락된 양쪽 모두에게
      for (const targetId of autoAccepted) {
        // [5e] 자동 수락은 양쪽 모두 알림 (수락됨 알림)
        await insertUserNotification(
          targetId,
          'contact_request_accepted',
          '초대 수락됨',
          `${senderName}님이 초대를 수락했습니다`,
          { counterpartUserId: req.user.id, counterpartUserName: senderName }
        )
        broadcastTo(targetId, {
          type: 'contact:request:accepted',
          counterpartUserId: req.user.id,
          counterpartUserName: senderName,
        })
        broadcastTo(req.user.id, {
          type: 'contact:request:accepted',
          counterpartUserId: targetId,
        })
      }
    } catch (wsErr) {
      log.warn('[contact-requests/bulk-invite] ws broadcast fail', wsErr.message)
    }
  } catch (e) {
    log.error('[contact-requests/bulk-invite]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// POST /api/contact-requests/:id/accept — 받은 초대 수락
//   [v3 2026-05-07 5d] 수락 시 자동으로:
//     1) 1:1 채팅방 생성 (이미 있으면 재사용)
//     2) 초대 메시지가 있으면 첫 메시지로 INSERT (sender = 초대 보낸 사람)
//     3) 양쪽에 WS room_created 발송 (채팅 목록 자동 갱신)
app.post('/api/contact-requests/:id/accept', auth, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'invalid id' })
  try {
    const { rows } = await query(
      `SELECT id, from_user_id, to_user_id, status, message FROM contact_requests WHERE id=$1 LIMIT 1`,
      [id]
    )
    if (!rows.length) return res.status(404).json({ error: '존재하지 않는 요청입니다.' })
    const r = rows[0]
    if (r.to_user_id !== req.user.id) {
      return res.status(403).json({ error: '본인이 받은 요청이 아닙니다.' })
    }
    if (r.status !== 'pending') {
      return res.status(409).json({ error: `이미 처리된 요청입니다. (status=${r.status})` })
    }

    // 1) 받은 요청 → accepted
    await query(`UPDATE contact_requests SET status='accepted' WHERE id=$1`, [id])
    // 2) 역방향 (내가 그 사람에게) accepted 자동 INSERT — 양쪽 표시 정상화
    await query(
      `INSERT INTO contact_requests (from_user_id, to_user_id, status, responded_at)
       VALUES ($1, $2, 'accepted', now())
       ON CONFLICT (from_user_id, to_user_id) DO UPDATE
         SET status='accepted', responded_at=now()`,
      [req.user.id, r.from_user_id]
    )

    // [5d] 3) 1:1 채팅방 자동 생성 + 초대 메시지 첫 메시지로 INSERT
    let createdRoomId = null
    let createdRoom = null
    try {
      // 두 사용자 사이의 활성 1:1 방이 이미 있는지 확인
      const { rows: existRooms } = await query(
        `SELECT r.id FROM rooms r
          WHERE r.type = 'direct'
            AND r.status NOT IN ('closed', 'request_cancelled')
            AND EXISTS (SELECT 1 FROM room_members rm1 WHERE rm1.room_id=r.id AND rm1.user_id=$1)
            AND EXISTS (SELECT 1 FROM room_members rm2 WHERE rm2.room_id=r.id AND rm2.user_id=$2)
          LIMIT 1`,
        [req.user.id, r.from_user_id]
      )

      if (existRooms.length) {
        createdRoomId = existRooms[0].id
      } else {
        // 보낸 사람 username 조회 (방 이름용)
        const { rows: senderInfo } = await query(
          `SELECT username, display_name FROM users WHERE id=$1 LIMIT 1`,
          [r.from_user_id]
        )
        const senderName = senderInfo[0]?.display_name || senderInfo[0]?.username || '알수없음'

        // 1:1 방 생성 — 방 이름은 보낸 사람 이름 (받는 사람 입장)
        const { rows: rRows } = await query(
          `INSERT INTO rooms (name, type, scope, created_by) VALUES ($1, 'direct', 'direct', $2) RETURNING id`,
          [senderName, r.from_user_id]
        )
        createdRoomId = rRows[0].id

        // 양쪽 room_members
        await query(
          `INSERT INTO room_members (room_id, user_id) VALUES ($1, $2), ($1, $3)`,
          [createdRoomId, r.from_user_id, req.user.id]
        )
      }

      // 초대 메시지가 있으면 첫 메시지로 INSERT (sender = 초대 보낸 사람)
      if (r.message && r.message.trim()) {
        const { rows: senderRow } = await query(
          `SELECT username, display_name FROM users WHERE id=$1 LIMIT 1`,
          [r.from_user_id]
        )
        const fromName = senderRow[0]?.display_name || senderRow[0]?.username || ''

        await query(
          `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
           VALUES ($1, $2, $3, 'text', $4)`,
          [createdRoomId, r.from_user_id, fromName, r.message]
        )
      }

      // 시스템 메시지 — 받은 사람이 수락했음 (양쪽 보임)
      const acceptorName = req.user.displayName || req.user.username || ''
      await query(
        `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
         SELECT $1, $2, $3, 'system', $4
         WHERE NOT EXISTS (
           SELECT 1 FROM messages
            WHERE room_id=$1 AND msg_type='system' AND content=$4
         )`,
        [createdRoomId, req.user.id, acceptorName, `대화방이 생성되었습니다.`]
      )

      // 풀 방 정보 (members 포함)
      const { rows: fullRoom } = await query(
        `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
           FROM rooms r WHERE r.id=$1`,
        [createdRoomId]
      )
      createdRoom = fullRoom[0] || null
    } catch (roomErr) {
      log.warn('[contact-requests/accept] auto room/message creation fail', roomErr.message)
    }

    res.json({ ok: true, roomId: createdRoomId })

    // [v3 2026-05-07] WS broadcast — 양쪽 모두에게 실시간 알림
    try {
      const myName = req.user.username || req.user.displayName || ''
      // [5e] 보낸 측 (from_user_id) 에게 user_notifications INSERT + WS push
      await insertUserNotification(
        r.from_user_id,
        'contact_request_accepted',
        '초대 수락됨',
        `${myName}님이 초대를 수락했습니다`,
        { counterpartUserId: req.user.id, counterpartUserName: myName, requestId: id, roomId: createdRoomId }
      )
      // 보낸 측 (from_user_id) 에게: 내가 수락했음 (Sidebar 즉시 갱신용)
      broadcastTo(r.from_user_id, {
        type: 'contact:request:accepted',
        counterpartUserId: req.user.id,
        counterpartUserName: myName,
        requestId: id,
        roomId: createdRoomId,
      })
      // 내 측에도 알림 (다른 디바이스 동기화용)
      broadcastTo(req.user.id, {
        type: 'contact:request:accepted',
        counterpartUserId: r.from_user_id,
        requestId: id,
        roomId: createdRoomId,
      })

      // [5d] room_created broadcast — 양쪽 채팅 목록에 자동 추가
      if (createdRoom) {
        broadcastTo(r.from_user_id, {
          type: 'room_created',
          room: createdRoom,
          isNewRequest: false,
        })
        broadcastTo(req.user.id, {
          type: 'room_created',
          room: createdRoom,
          isNewRequest: false,
        })
      }
    } catch (wsErr) {
      log.warn('[contact-requests/accept] ws broadcast fail', wsErr.message)
    }
  } catch (e) {
    log.error('[contact-requests/accept]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// POST /api/contact-requests/:id/reject — 받은 초대 거절
app.post('/api/contact-requests/:id/reject', auth, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'invalid id' })
  try {
    const { rows } = await query(
      `SELECT id, to_user_id, status FROM contact_requests WHERE id=$1 LIMIT 1`,
      [id]
    )
    if (!rows.length) return res.status(404).json({ error: '존재하지 않는 요청입니다.' })
    const r = rows[0]
    if (r.to_user_id !== req.user.id) {
      return res.status(403).json({ error: '본인이 받은 요청이 아닙니다.' })
    }
    if (r.status !== 'pending') {
      return res.status(409).json({ error: `이미 처리된 요청입니다. (status=${r.status})` })
    }
    // 거절 처리 — from_user_id 도 같이 가져옴 (broadcast용)
    const { rows: full } = await query(
      `SELECT from_user_id FROM contact_requests WHERE id=$1 LIMIT 1`,
      [id]
    )
    await query(`UPDATE contact_requests SET status='rejected' WHERE id=$1`, [id])
    res.json({ ok: true })

    // [v3 2026-05-07] WS broadcast — 보낸 측에 거절 알림
    try {
      const fromUserId = full[0]?.from_user_id
      if (fromUserId) {
        const myName = req.user.username || req.user.displayName || ''
        // [5e] 보낸 측에 user_notifications INSERT + WS push
        await insertUserNotification(
          fromUserId,
          'contact_request_rejected',
          '초대 거절됨',
          `${myName}님이 초대를 거절했습니다`,
          { counterpartUserId: req.user.id, counterpartUserName: myName, requestId: id }
        )
        broadcastTo(fromUserId, {
          type: 'contact:request:rejected',
          counterpartUserId: req.user.id,
          counterpartUserName: myName,
          requestId: id,
        })
      }
    } catch (wsErr) {
      log.warn('[contact-requests/reject] ws broadcast fail', wsErr.message)
    }
  } catch (e) {
    log.error('[contact-requests/reject]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// DELETE /api/contact-requests/:id — 발신자 측 취소
app.delete('/api/contact-requests/:id', auth, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'invalid id' })
  try {
    const { rows } = await query(
      `SELECT id, from_user_id, status FROM contact_requests WHERE id=$1 LIMIT 1`,
      [id]
    )
    if (!rows.length) return res.status(404).json({ error: '존재하지 않는 요청입니다.' })
    const r = rows[0]
    if (r.from_user_id !== req.user.id) {
      return res.status(403).json({ error: '본인이 보낸 요청이 아닙니다.' })
    }
    if (r.status !== 'pending') {
      return res.status(409).json({ error: `이미 처리된 요청은 취소할 수 없습니다.` })
    }
    // 취소 처리 — to_user_id 도 같이 가져옴 (broadcast용)
    const { rows: full } = await query(
      `SELECT to_user_id FROM contact_requests WHERE id=$1 LIMIT 1`,
      [id]
    )
    await query(`UPDATE contact_requests SET status='cancelled' WHERE id=$1`, [id])
    res.json({ ok: true })

    // [v3 2026-05-07] WS broadcast — 받는 측에 취소 알림 (받은 알림 사라짐)
    try {
      const toUserId = full[0]?.to_user_id
      if (toUserId) {
        broadcastTo(toUserId, {
          type: 'contact:request:cancelled',
          counterpartUserId: req.user.id,
          requestId: id,
        })
      }
    } catch (wsErr) {
      log.warn('[contact-requests/cancel] ws broadcast fail', wsErr.message)
    }
  } catch (e) {
    log.error('[contact-requests/cancel]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// GET /api/contact-requests/incoming — 받은 초대 (pending 만)
app.get('/api/contact-requests/incoming', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT cr.id, cr.from_user_id, cr.message, cr.created_at,
              u.username, u.email, u.avatar_base64, u.alias_seq,
              t.id AS tenant_id, t.tenant_name, t.member_type
         FROM contact_requests cr
         JOIN users u   ON u.id = cr.from_user_id
         JOIN tenants t ON t.id = u.tenant_id
        WHERE cr.to_user_id = $1
          AND cr.status = 'pending'
          AND u.is_active = TRUE
        ORDER BY cr.created_at DESC
        LIMIT 200`,
      [req.user.id]
    )
    res.json(rows.map(r => ({
      id: r.id,
      fromUserId: r.from_user_id,
      message: r.message || '',
      createdAt: r.created_at,
      sender: {
        id: r.from_user_id,
        username: r.username,
        displayName: userDisplayName(r.username, r.alias_seq || 0),
        email: r.email,
        avatarUrl: r.avatar_base64 || null,
        tenantId: r.tenant_id,
        tenantName: r.tenant_name,
        memberType: r.member_type || 1,
        accountType: memberTypeToAccountType(r.member_type || 1),
      },
    })))
  } catch (e) {
    log.error('[contact-requests/incoming]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// GET /api/external-invite/:token — 토큰 검증 (InvitePage에서 호출)
app.get('/api/external-invite/:token', async (req, res) => {
  const { token } = req.params
  const { rows } = await query(
    `SELECT ei.id, ei.status, ei.expires_at, ei.invitee_email, ei.room_id,
            COALESCE(ei.invite_type, 'partner') AS invite_type,
            u.username AS inviter_name, t.tenant_name AS inviter_tenant,
            r.name AS room_name, r.type AS room_type
     FROM external_invites ei
     JOIN users u ON u.id = ei.inviter_id
     JOIN tenants t ON t.id = u.tenant_id
     LEFT JOIN rooms r ON r.id = ei.room_id
     WHERE ei.token = $1`, [token]
  )
  if (!rows.length) return res.status(404).json({ error: '유효하지 않은 초대 링크입니다.' })

  const inv = rows[0]
  if (inv.status === 'used')    return res.status(410).json({ error: '이미 사용된 초대 링크입니다.', status: 'used' })
  if (new Date(inv.expires_at) < new Date())
    return res.status(410).json({ error: '초대 링크가 만료되었습니다. 재초대를 요청하세요.', status: 'expired' })

  // [v3.1 PATCH 2026-04-27]
  // 이미 가입된 파트너 계정인지 + 동일 테넌트 재초대인지 확인
  // → InvitePage 가 로그인/가입/안내 분기에 사용
  let alreadyRegistered = false
  let registeredUsername = null
  let sameTenant = false
  let inviterTenantName = ''
  try {
    const { rows: ex } = await query(
      `SELECT u.id, u.username, u.password
         FROM users u JOIN tenants t ON t.id = u.tenant_id
        WHERE u.email = $1 AND t.member_type = 9
        ORDER BY u.created_at DESC NULLS LAST LIMIT 1`,
      [inv.invitee_email]
    )
    if (ex.length && ex[0].password && /^\$2[aby]\$/.test(ex[0].password)) {
      // bcrypt 해시 = 정상 가입된 파트너 (사용자가 비번 설정한 계정)
      alreadyRegistered = true
      registeredUsername = ex[0].username
      const partnerId = ex[0].id

      // 초대자의 테넌트 정보 + 동일 테넌트 검사
      const { rows: it } = await query(
        `SELECT u.tenant_id, t.tenant_name
           FROM users u JOIN tenants t ON t.id = u.tenant_id
          WHERE u.id = $1`, [inv.inviter_id]
      )
      if (it.length) {
        inviterTenantName = it[0].tenant_name
        const { rows: piRow } = await query(
          `SELECT 1 FROM partner_invites
            WHERE partner_id = $1 AND tenant_id = $2 LIMIT 1`,
          [partnerId, it[0].tenant_id]
        )
        sameTenant = piRow.length > 0
      }
    }
  } catch (e) {
    // 검사 실패는 무시 — 신규 가입 플로우로 진행
  }

  res.json({
    ok: true,
    email: inv.invitee_email,
    inviteType: inv.invite_type || 'partner',   // 'partner' | 'guest'
    inviterName: inv.inviter_name,
    inviterTenant: inv.inviter_tenant,
    roomName: inv.room_name || '1:1 채팅',
    roomType: inv.room_type || 'direct',
    alreadyRegistered,                          // [v3] 로그인 폼 노출 결정
    registeredUsername,                         // [v3] 기존 닉네임 표시용
    sameTenant,                                 // [v3.1] 동일 테넌트 재초대 여부
    inviterTenantName,                          // [v3.1] 초대자 회사명
  })
})

// POST /api/external-invite/:token/join — 파트너 계정 생성 + 방 참여
// password 전달 시: 파트너 계정 (재로그인 가능) / 미전달 시: 1회용 게스트
app.post('/api/external-invite/:token/join', async (req, res) => {
  const { token } = req.params
  const { nickname, password, company } = req.body
  if (!nickname?.trim()) return res.status(400).json({ error: '닉네임을 입력하세요.' })
  const companyName = (company || '').trim()
  if (password !== undefined && password.length < 8)
    return res.status(400).json({ error: '비밀번호는 8자 이상이어야 합니다.' })

  const { rows } = await query(
    `SELECT * FROM external_invites WHERE token=$1`, [token]
  )
  if (!rows.length) return res.status(404).json({ error: '유효하지 않은 링크입니다.' })
  const inv = rows[0]
  if (inv.status === 'used') return res.status(410).json({ error: '이미 사용된 링크입니다.' })
  if (new Date(inv.expires_at) < new Date()) return res.status(410).json({ error: '링크가 만료되었습니다.' })

  // 이미 게스트/파트너 계정이 있으면 재사용 (이메일 기준 — 비회원 테넌트만)
  let userId
  const { rows: existUser } = await query(
    `SELECT u.id, u.password, u.username
       FROM users u JOIN tenants t ON t.id=u.tenant_id
      WHERE u.email=$1 AND t.member_type=9
      ORDER BY u.created_at DESC NULLS LAST LIMIT 1`, [inv.invitee_email]
  )

  // [v3 2026-04-28] invite_type 가 가입 유형의 진실의 원천
  //   guest 링크: 비번이 들어와도 무시 — 무조건 1회성
  //   partner 링크: 비번 8자 이상이면 파트너 / 미입력이면 가입 화면 자체가 없음
  // v2 의 "비번 길이로 자동 분류" 는 1회성/파트너 혼동 원인 → 제거
  const inviteType = inv.invite_type || 'partner'  // 구 데이터 fallback
  const isPartnerAccount = inviteType === 'partner' && !!(password && password.length >= 8)

  if (existUser.length) {
    userId = existUser[0].id
    // [v3 PATCH 2026-04-27]
    // 이미 가입한 파트너 계정 + 비번 들어옴 → 로그인 (비번 검증, 비번 갱신 X)
    // 게스트만 있고 비번 들어옴 → 파트너 계정 업그레이드
    if (isPartnerAccount) {
      const stored = existUser[0].password
      const validHash = stored && /^\$2[aby]\$/.test(stored)
      const matched = validHash
        ? await bcrypt.compare(password, stored).catch(() => false)
        : false
      if (matched) {
        // 기존 파트너 계정 — 로그인 성공
        // 닉네임 변경 의도가 명확하면 갱신
        if (nickname.trim() && nickname.trim() !== existUser[0].username) {
          await query(`UPDATE users SET username=$1 WHERE id=$2`,
            [nickname.trim(), userId])
        }
      } else if (validHash) {
        // 비번 불일치 — 로그인 실패
        return res.status(401).json({
          error: '이미 가입된 이메일입니다. 비밀번호가 일치하지 않습니다.',
          alreadyRegistered: true,
        })
      } else {
        // 게스트 계정 (랜덤 해시) — 파트너 계정 업그레이드
        const hashed = await bcrypt.hash(password, 10)
        await query(`UPDATE users SET username=$1, password=$2 WHERE id=$3`,
          [nickname.trim(), hashed, userId])
        // [v3 2026-04-28] 게스트→파트너 업그레이드 시 tenant_type 도 9→2 로 변경
        //   sync_tenant_member_type 트리거가 member_type 자동 갱신
        //   [2026-06-24] 본인 입력 소속(회사명)이 있으면 tenant_name 으로, 없으면 '개인'
        await query(
          `UPDATE tenants SET tenant_type=2,
                              tenant_name = COALESCE(NULLIF($2,''), '개인')
            WHERE id = (SELECT tenant_id FROM users WHERE id=$1)
              AND tenant_type=9`,
          [userId, companyName]
        ).catch(e => log.warn('[join] tenant_type 업그레이드 실패:', e.message))
      }
    } else {
      // 비번 미전달 (게스트 모드) — 닉네임만 갱신
      await query(`UPDATE users SET username=$1 WHERE id=$2`, [nickname.trim(), userId])
    }
    // ── 파트너 관계 기록 (신규 테넌트에서 재초대 시 N:N 관계 추가) ──
    // 초대자의 테넌트 조회 후 partner_invites에 UPSERT
    const { rows: inviterInfo } = await query(
      `SELECT tenant_id FROM users WHERE id=$1`, [inv.inviter_id]
    )
    if (inviterInfo.length) {
      await query(
        `INSERT INTO partner_invites (partner_id, inviter_id, tenant_id)
         SELECT $1, $2, $3
         WHERE NOT EXISTS (
           SELECT 1 FROM partner_invites WHERE partner_id=$1 AND inviter_id=$2
         )`,
        [userId, inv.inviter_id, inviterInfo[0].tenant_id]
      ).catch(e => log.warn('[join] partner_invites 기록 실패:', e.message))
    }
  } else {
    // [v3 2026-04-28] 신규 계정 생성 — 파트너(2) / 게스트(9) 분리
    //   파트너: tenant_type=2, 비밀번호 설정, 라벨 'P-NNN/파트너-NNN'
    //   게스트: tenant_type=9, 랜덤 비밀번호, 라벨 'P-NNN/비회원-NNN'
    const { rows: seqRows } = await query(
      `SELECT COALESCE(MAX(CAST(REGEXP_REPLACE(tenant_id,'P-','') AS INT)),0)+1 AS seq FROM tenants WHERE tenant_id LIKE 'P-%'`
    )
    const seq = seqRows[0]?.seq || 1
    const tenantLabel = isPartnerAccount
      ? (companyName || '개인')   // 파트너: 본인 입력 소속(회사명), 미입력이면 '개인'
      : `비회원-${seq}`
    const newTenantType = isPartnerAccount ? 2 : 9   // 파트너=2 / 게스트=9
    const { rows: tenant } = await query(
      `INSERT INTO tenants (tenant_id, tenant_name, is_active, is_external_visible, tenant_type)
       VALUES ($1,$2,TRUE,FALSE,$3) RETURNING id`,
      [`P-${seq}`, tenantLabel, newTenantType]
    )
    const tenantId = tenant[0].id
    const pw = isPartnerAccount
      ? await bcrypt.hash(password, 10)
      : await bcrypt.hash(Math.random().toString(36), 10)
    const { rows: newUser } = await query(
      `INSERT INTO users (email, username, password, tenant_id, is_approved, is_active, is_external_visible, invited_by)
       VALUES ($1,$2,$3,$4,TRUE,TRUE,FALSE,$5) RETURNING id`,
      [inv.invitee_email, nickname.trim(), pw, tenantId, inv.inviter_id]
    )
    userId = newUser[0].id

    // ── 파트너 관계 기록 (신규 계정) ──
    const { rows: inviterTenantRow } = await query(
      `SELECT tenant_id FROM users WHERE id=$1`, [inv.inviter_id]
    )
    if (inviterTenantRow.length) {
      await query(
        `INSERT INTO partner_invites (partner_id, inviter_id, tenant_id)
         SELECT $1, $2, $3
         WHERE NOT EXISTS (
           SELECT 1 FROM partner_invites WHERE partner_id=$1 AND inviter_id=$2
         )`,
        [userId, inv.inviter_id, inviterTenantRow[0].tenant_id]
      ).catch(e => log.warn('[join] partner_invites 신규 기록 실패:', e.message))
    }
  }

  // ── [NEW 2026-06-24] 초대 승인 시 초대자 ↔ 파트너 contact_requests accepted 양방향 생성 ──
  //   협업 탭은 외부 테넌트 사용자를 contact_requests(accepted) 기준으로 노출하므로,
  //   가입 즉시 양방향 accepted 를 만들어 주소록>협업 에 자동 추가되게 함.
  if (inv.inviter_id && userId && inv.inviter_id !== userId) {
    try {
      // [FIX 2026-06-24] ON CONFLICT 제약(from_user_id,to_user_id)이 없는 DB 에서
      //   INSERT 가 통째로 실패하던 문제 → UPDATE 후 없으면 INSERT (제약 무관) 양방향.
      for (const [a, b] of [[inv.inviter_id, userId], [userId, inv.inviter_id]]) {
        const upd = await query(
          `UPDATE contact_requests SET status='accepted', responded_at=now()
            WHERE from_user_id=$1 AND to_user_id=$2`,
          [a, b]
        )
        if (!upd.rowCount) {
          await query(
            `INSERT INTO contact_requests (from_user_id, to_user_id, status, responded_at)
             SELECT $1, $2, 'accepted', now()
             WHERE NOT EXISTS (
               SELECT 1 FROM contact_requests WHERE from_user_id=$1 AND to_user_id=$2
             )`,
            [a, b]
          )
        }
      }
    } catch (e) { log.warn('[join] contact_requests 자동생성 실패:', e.message) }
  }

  // ── [정책] 방 생성·참여는 여기서 하지 않음 ─────────────────────────
  //   가입 시점에는 계정 생성 + 로그인까지만 처리
  //   대화는 초대자가 나중에 "대화 요청" → 수락 시점에 방이 만들어짐
  //   (파트너 목록에만 등록되어 초대자가 언제든 1:1 요청 가능)

  // 파트너 가입 완료 → 초대자 + 해당 테넌트 전체 사용자에게 주소록 동기화 이벤트
  try {
    const { rows: inviterTenant } = await query(
      `SELECT u.id FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       WHERE u.tenant_id = (SELECT tenant_id FROM users WHERE id=$1)
         AND u.is_active = TRUE
         AND t.member_type != 9`,
      [inv.inviter_id]
    )
    for (const tu of inviterTenant) {
      sendToUser(tu.id, {
        type:         'partner_joined',
        userId:       userId,
        username:     nickname.trim(),
        email:        inv.invitee_email,
        tenantName:   companyName || '개인',
        isPartnerAccount: isPartnerAccount,
      })
    }
  } catch(e) {
    log.warn('[join] 테넌트 브로드캐스트 실패:', e.message)
  }

  // 토큰 사용 처리
  await query(
    `UPDATE external_invites SET status='used', used_at=NOW() WHERE token=$1`, [token]
  )

  // [v3 2026-04-28] 가입 직후 사용자 정보 조회 — broadcast 와 JWT 모두에서 사용
  const { rows: userInfo } = await query(
    `SELECT u.*, t.tenant_name, t.member_type, t.is_external_visible AS tenant_ext_visible
     FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1`, [userId]
  )
  const u = userInfo[0]
  const realMemberType = Number(u.member_type) || (isPartnerAccount ? 2 : 9)

  // [v3 2026-04-28] 가입 즉시 채팅방 입장 처리
  //   사양: 1회성 게스트는 초대받은 채팅방에 즉시 입장
  //   파트너도 동일 — invitee 가 화면에서 바로 대화 시작 가능해야 함
  //
  //   초대 링크에 room_id 있음: 해당 방에 멤버로 추가
  //   초대 링크에 room_id 없음: 초대자와 1:1 direct 방 신규 생성
  let joinedRoomId = inv.room_id || null
  try {
    if (joinedRoomId) {
      // 기존 방에 추가 — 중복 방지
      await query(
        `INSERT INTO room_members (room_id, user_id, joined_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (room_id, user_id) DO NOTHING`,
        [joinedRoomId, userId]
      )
    } else {
      // 1:1 direct 방 신규 생성 (초대자 ↔ 새 가입자)
      const { rows: newRoom } = await query(
        `INSERT INTO rooms (type, name, status, created_at)
         VALUES ('direct', $1, 'active', NOW())
         RETURNING id`,
        [nickname.trim()]  // 1:1 방은 상대방 이름이 표시됨
      )
      joinedRoomId = newRoom[0].id
      // 두 사용자 모두 멤버로 추가
      await query(
        `INSERT INTO room_members (room_id, user_id, joined_at) VALUES
           ($1, $2, NOW()),
           ($1, $3, NOW())
         ON CONFLICT (room_id, user_id) DO NOTHING`,
        [joinedRoomId, inv.inviter_id, userId]
      )
    }

    // ── [v3 2026-04-28] 시스템 메시지 INSERT + broadcast ──
    //   사양: "닉네임님이 참여하였습니다" 시스템 메시지 표시
    //   v2 누락: INSERT 만 하고 broadcast 안 해서 채팅창에 안 보였음
    let sysMsg = null
    try {
      const { rows: msgRows } = await query(
        `INSERT INTO messages (room_id, sender_id, sender_name, content, type, created_at)
         VALUES ($1, NULL, '시스템', $2, 'system', NOW())
         RETURNING id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                   content, type, created_at AS "createdAt"`,
        [joinedRoomId, `${nickname.trim()}님이 참여하였습니다.`]
      )
      sysMsg = msgRows[0] || null
    } catch (e) {
      log.warn('[join] 시스템 메시지 INSERT 실패:', e.message)
    }

    // ── [v3 2026-04-28] WebSocket broadcast — 4가지 동기화 ──
    //   1) room_member_joined: 초대자에게 방/멤버 정보 + 새 가입자 user 정보 전달
    //   2) message: 시스템 메시지를 모든 방 멤버에게 전달 (채팅창 표시용)
    //   3) user_updated: 새 가입자 정보를 같은 방 멤버 모두에게 전달 (users 스토어 갱신)
    //   4) online_users: 새 가입자에게 현재 방 멤버들의 온라인 상태 전달 (오프라인 표시 방지)
    try {
      // 1) 방 정보 + 멤버 전체 조회 (broadcast 용)
      const { rows: roomRows } = await query(
        `SELECT r.id, r.type, r.name, r.status, r.created_at AS "createdAt",
                ARRAY(SELECT user_id FROM room_members WHERE room_id=r.id) AS members
           FROM rooms r WHERE r.id=$1`, [joinedRoomId]
      )
      const roomInfo = roomRows[0] || { id: joinedRoomId, members: [inv.inviter_id, userId] }

      // 2) 새 가입자의 사용자 정보 (avatar, alias_seq 등)
      const newUserInfo = {
        id: u.id,
        username: nickname.trim(),
        displayName: nickname.trim(),
        email: u.email,
        avatarUrl: u.avatar_base64 || null,
        tenantId: u.tenant_id,
        tenantName: u.tenant_name || '',
        memberType: realMemberType,
        accountType: memberTypeToAccountType(realMemberType),
        aliasSeq: u.alias_seq || 0,
        isExternalVisible: u.is_external_visible !== false,
      }

      // 3) 방 멤버들에게 broadcast — 시스템 메시지 + room_member_joined + user_updated
      const memberIds = roomInfo.members || []
      wss.clients.forEach(c => {
        if (c.readyState !== WebSocket.OPEN || !c._userId) return
        if (!memberIds.includes(c._userId)) return  // 이 방의 멤버만

        // 3-1) 시스템 메시지 — 채팅창에 즉시 표시
        if (sysMsg) {
          try {
            c.send(JSON.stringify({ type: 'message', message: sysMsg }))
          } catch (_) {}
        }

        // 3-2) 새 가입자 user 정보 — users 스토어 추가/갱신 (UUID/'...' 표시 방지)
        try {
          c.send(JSON.stringify({ type: 'user_updated', user: newUserInfo }))
        } catch (_) {}

        // 3-3) 초대자에게: 방 멤버 갱신 + 방 정보 (이미 방 있으면 멤버만 갱신)
        //   기존 member_joined 핸들러가 클라이언트에 있으므로 같은 이벤트명 사용
        if (c._userId === inv.inviter_id) {
          try {
            c.send(JSON.stringify({
              type: 'member_joined',
              roomId: joinedRoomId,
              userId: userId,
              username: nickname.trim(),
              members: roomInfo.members,
              userInfo: newUserInfo,        // 클라가 mergeUsers() 로 추가
              roomInfo: roomInfo,           // 방이 새로 생긴 경우 추가
              isNewRoom: !inv.room_id,      // 새로 생성된 방 여부
            }))
          } catch (_) {}
        }
      })

      // 4) 새 가입자에게 — 현재 방 멤버들의 온라인 상태 동기화
      //    가입자의 클라이언트가 방금 연결되었으므로 online_users 로 초대자가 온라인임을 알려줘야 함
      //    (가입자 WS 가 connect 후 auth_ok 받으면 자동으로 online_users 받지만, 타이밍상 이미 끝났을 수 있음)
      //    여기서는 명시적으로 초대자의 온라인 상태를 한 번 더 push
      const onlineUserIds = []
      wss.clients.forEach(c => {
        if (c.readyState === WebSocket.OPEN && c._userId && memberIds.includes(c._userId)) {
          onlineUserIds.push(c._userId)
        }
      })
      // 새 가입자 본인의 ws 는 아직 connect 안 됐을 수 있음 — sendToUser 로 시도
      sendToUser?.(userId, {
        type: 'online_users',
        users: onlineUserIds,
      })

    } catch (e) {
      log.warn('[join] 멤버 추가 broadcast 실패:', e.message)
    }
  } catch (e) {
    log.error('[join] 방 입장 처리 실패:', e.message)
    // 방 입장 실패해도 가입 자체는 성공으로 처리 (사용자가 로그인 상태)
  }

  // JWT 발급 (로그인과 동일)
  // [v3 2026-04-28] u 와 realMemberType 은 broadcast 블록 위에서 이미 선언됨 (재조회 불필요)
  const jwt = await import('jsonwebtoken')
  const jwtToken = jwt.default.sign(
    { id: u.id, email: u.email, username: nickname.trim(), displayName: nickname.trim(),
      tenantId: u.tenant_id, memberType: realMemberType },
    process.env.JWT_SECRET || 'dev_secret',
    { expiresIn: '30d' }
  )

  res.json({
    ok: true,
    token: jwtToken,
    roomId:           joinedRoomId,    // [v3] 가입 즉시 입장한 방 ID — 클라이언트가 자동 진입
    userId:           u.id,
    username:         nickname.trim(),
    displayName:      nickname.trim(),
    email:            u.email,
    tenantId:         u.tenant_id,
    tenantName:       u.tenant_name || '',
    memberType:       realMemberType,
    accountType:      memberTypeToAccountType(realMemberType),  // [v3] 'partner'|'guest'
    isPartnerAccount: isPartnerAccount,
  })
})

// POST /api/rooms/group
app.post('/api/rooms/group', auth, async (req, res) => {
  const { name, memberIds, scope = 'tenant' } = req.body;
  // 비회원 그룹 생성 제한
  if (await isNonMember(req.user.id))
    return res.status(403).json({ error: '비회원은 그룹 채팅을 만들 수 없습니다. 초대를 통해 참여하세요.' })
  const inviteeIds = [...new Set((memberIds || []).filter(id => id !== req.user.id))];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tenantId = scope === 'tenant' ? req.user.tenantId : null;
    // 방장만 room_members에 추가
    const { rows: rRows } = await client.query(
      `INSERT INTO rooms (name,type,scope,tenant_id,created_by) VALUES ($1,'group',$2,$3,$4) RETURNING *`,
      [name || '그룹 채팅', scope, tenantId, req.user.id]
    );
    const room = rRows[0];
    await client.query(
      'INSERT INTO room_members (room_id, user_id) VALUES ($1, $2)',
      [room.id, req.user.id]
    );
    await client.query('COMMIT');
    room.members = [req.user.id];

    // 방장 화면에 방 생성 알림
    broadcast(room.id, { type: 'room_created', room });
    res.json(room);

    // 클라이언트가 HTTP 응답 처리(setCurrentRoom) 완료 후 WS 메시지를 받도록 딜레이
    await new Promise(r => setTimeout(r, 300));

    // 시스템 메시지: 방 생성
    await insertSystemMsg(room.id, req.user.id, cleanDisplayName(req.user.displayName, req.user.username), 'created',
      { targetName: cleanDisplayName(req.user.displayName, req.user.username) })

    // inviteeIds가 없으면 멤버 없음 안내 시스템 메시지
    if (inviteeIds.length === 0) {
      await new Promise(r => setTimeout(r, 150))
      await insertSystemMsg(room.id, req.user.id,
        cleanDisplayName(req.user.displayName, req.user.username), 'no_members', {})
    }

    // inviteeIds에 초대장 발송
    const { rows: inviter } = await query(
      'SELECT username, t.tenant_name FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1',
      [req.user.id]
    )
    for (const uid of inviteeIds) {
      // 초대 대상자 유효성 검증
      const { rows: validCheck } = await query(
        `SELECT u.id FROM users u JOIN tenants t ON t.id=u.tenant_id
         WHERE u.id=$1 AND u.is_active=TRUE
           AND t.is_active=TRUE
           AND (t.member_type = 1 OR u.is_approved = TRUE)
           AND (
           u.tenant_id=$2
           OR (
             u.is_external_visible=TRUE
             AND (t.is_external_visible=TRUE OR t.member_type=9)
           )
         )`,
        [uid, req.user.tenantId]
      )
      if (!validCheck.length) continue
      try {
        const { rows } = await query(
          `INSERT INTO invitations (room_id, inviter_id, invitee_id)
           VALUES ($1,$2,$3)
           ON CONFLICT (room_id, invitee_id) DO UPDATE SET status='pending', created_at=NOW()
           RETURNING id`,
          [room.id, req.user.id, uid]
        )
        if (!rows.length) continue
        // 대상 유저 이름 조회
        const { rows: targetRows } = await query(
          'SELECT username, alias_seq FROM users WHERE id=$1', [uid]
        )
        const targetName = targetRows[0] ? userDisplayName(targetRows[0].username, targetRows[0].alias_seq||0) : '알 수 없음'
        // 시스템 메시지: 초대 발송
        await insertSystemMsg(room.id, req.user.id, cleanDisplayName(req.user.displayName, req.user.username), 'invited',
          { targetName })
        // WS 초대 알림
        wss.clients.forEach(c => {
          if (c.readyState !== WebSocket.OPEN) return
          const sess = sessions.get(c)
          if (sess?.userId === uid) {
            c.send(JSON.stringify({
              type: 'room_invitation',
              invitation: {
                id: rows[0].id,
                roomId: room.id,
                roomName: room.name,
                inviterName: inviter[0]?.username,
                inviterTenant: inviter[0]?.tenant_name,
                inviterId: req.user.id,       // 자신 초대 필터링용
                members: room.members || [],   // [버그수정] 수신자 멤버 0명 방지
                createdAt: new Date().toISOString(),
              },
            }))
          }
        })
      } catch (e) { log.error('[group-invite]', e) }
    }
  } catch (e) {
    await client.query('ROLLBACK');
    log.error('[group room]', e); res.status(500).json({ error:'서버 오류' });
  } finally { client.release(); }
});

// GET /api/rooms/:roomId/messages
app.get('/api/rooms/:roomId/messages', auth, async (req, res) => {
  try {
    // 현재 멤버이거나, 이전에 이 방에 속했던 사람(room_left_history)도 조회 허용
    const { rows: member } = await query(
      `SELECT joined_at FROM (
         SELECT rm.joined_at FROM room_members rm WHERE rm.room_id=$1 AND rm.user_id=$2
         UNION ALL
         SELECT rlh.left_at AS joined_at FROM room_left_history rlh
           WHERE rlh.room_id=$1 AND rlh.user_id=$2
       ) _jt
       ORDER BY joined_at DESC
       LIMIT 1`,
      [req.params.roomId, req.user.id]
    );
    if (!member.length) return res.status(403).json({ error:'접근 권한 없음' });
    const { rows } = await query(
      `SELECT id, room_id AS "roomId", sender_id AS "senderId",
              sender_name AS "senderName", sender_tenant_name AS "senderTenantName",
              msg_type AS type, msg_type, content, file_name AS "fileName",
              file_size AS "fileSize", file_url AS "fileUrl",
              channel_id AS "channelId", created_at AS "createdAt",
              COALESCE(is_deleted, FALSE) AS "isDeleted",
              deleted_at AS "deletedAt", deleted_by AS "deletedBy"
       FROM messages
       WHERE room_id=$1
         AND created_at >= $2
       ORDER BY created_at DESC LIMIT 100`, [req.params.roomId, member[0].joined_at]
    );
    res.json(rows.reverse());
  } catch (e) { log.error('[messages]', e); res.status(500).json({ error:'서버 오류' }); }
});

// ── PUT /api/rooms/:roomId/read — 읽음 커서 저장 (DB 기반 멀티탭/기기 동기화) ──
app.put('/api/rooms/:roomId/read', auth, async (req, res) => {
  try {
    const { roomId } = req.params
    const userId = req.user.id
    await query(
      `INSERT INTO message_reads (user_id, room_id, last_read_at)
       VALUES ($1,$2,NOW())
       ON CONFLICT (user_id, room_id) DO UPDATE SET last_read_at=NOW()`,
      [userId, roomId]
    )
    // [CHANGE 2026-06-23] 같은 방 전체에 읽음 동기화 broadcast
    //   - 본인 다른 탭/기기: unreadCount 배지 제거 (readerId == 내 id)
    //   - 상대방: 말풍선 안읽음 숫자 차감 (readerId != 내 id → read-counts 재조회)
    try {
      await broadcast(roomId, { type:'read_sync', roomId, userId, readerId: userId })
    } catch (e) {
      // broadcast 실패 시 fallback — 본인 다른 탭/기기에만
      wss.clients.forEach(c => {
        const s = sessions.get(c)
        if (c.readyState === WebSocket.OPEN && s?.userId === userId) {
          c.send(JSON.stringify({ type:'read_sync', roomId, userId, readerId: userId }))
        }
      })
    }
    res.json({ ok: true })
  } catch(e) { log.error('[rooms/read]', e); res.status(500).json({ error:'읽음 처리 실패' }) }
})

// ── GET /api/rooms/:roomId/read-counts — 메시지별 읽음 수 (말풍선 안읽음 숫자용) ──
//   [NEW 2026-06-23] 방 단위 읽음커서(message_reads.last_read_at) 기반으로
//   각 메시지를 "본인 제외 몇 명이 읽었는지" 계산.
//   응답: { [messageId]: { read_count, total_recipients } }
app.get('/api/rooms/:roomId/read-counts', auth, async (req, res) => {
  try {
    const { roomId } = req.params
    const userId = req.user.id
    // 방 멤버(본인 포함) 읽음커서
    const { rows: members } = await query(
      `SELECT rm.user_id, mr.last_read_at
         FROM room_members rm
         LEFT JOIN message_reads mr ON mr.room_id=rm.room_id AND mr.user_id=rm.user_id
        WHERE rm.room_id=$1`,
      [roomId]
    )
    // 내가 보낸 메시지들 (안읽음 숫자는 내 메시지에만 표시)
    const { rows: msgs } = await query(
      `SELECT id, created_at FROM messages
        WHERE room_id=$1 AND sender_id=$2 AND COALESCE(is_deleted,FALSE)=FALSE
        ORDER BY created_at DESC LIMIT 100`,
      [roomId, userId]
    )
    // 본인 제외 수신 대상
    const recipients = members.filter(m => m.user_id !== userId)
    const totalRecipients = recipients.length
    const result = {}
    for (const msg of msgs) {
      const mt = new Date(msg.created_at).getTime()
      // last_read_at >= 메시지시각 → 읽음
      const readCount = recipients.reduce((acc, m) => {
        if (m.last_read_at && new Date(m.last_read_at).getTime() >= mt) return acc + 1
        return acc
      }, 0)
      result[msg.id] = { read_count: readCount, total_recipients: totalRecipients }
    }
    res.json(result)
  } catch (e) { log.error('[rooms/read-counts]', e); res.status(500).json({ error:'읽음수 조회 실패' }) }
})

// ── GET /api/rooms/unread-counts — DB 기반 미읽음 카운트 ──
app.get('/api/rooms/unread-counts', auth, async (req, res) => {
  try {
    const userId = req.user.id
    const { rows } = await query(
      `SELECT m.room_id AS "roomId", COUNT(*) AS count
       FROM messages m
       JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$1
       LEFT JOIN message_reads mr ON mr.room_id=m.room_id AND mr.user_id=$1
       WHERE m.sender_id != $1
         AND m.msg_type NOT IN ('system','video_invite','voice_invite','direct_accepted')
         -- [FIX] fallback: '1970-01-01' → rm.joined_at
         -- 기존: message_reads 레코드 없으면 1970년부터 전체 카운트 → 읽은 메시지도 unread로 표시
         -- 수정: 가입 시점 이후만 카운트 → 의미적으로 정확 + stale unread 방지
         AND m.created_at > COALESCE(mr.last_read_at, rm.joined_at)
       GROUP BY m.room_id`,
      [userId]
    )
    const result = {}
    rows.forEach(r => { result[r.roomId] = Number(r.count) })
    res.json(result)
  } catch(e) { log.error('[rooms/unread-counts]', e); res.status(500).json({ error:'미읽음 조회 실패' }) }
})

// POST /api/upload
// [FIX 2026-03-20] multer 에러를 JSON으로 응답 (기존: HTML 에러 페이지 반환)
app.post('/api/upload', auth, (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      // Multer 에러 (파일 크기 초과 등)
      if (err.code === 'LIMIT_FILE_SIZE') {
        const mb = Math.round(MAX_FILE_SIZE / 1024 / 1024)
        return res.status(413).json({ error: `파일 크기는 ${mb}MB 이하만 가능합니다.` })
      }
      log.error('[upload] multer error:', err)
      return res.status(500).json({ error: '파일 업로드 실패: ' + (err.message || '알 수 없는 오류') })
    }
    if (!req.file) return res.status(400).json({ error: '파일이 없습니다.' })
    try {
      const fileName = Buffer.from(req.file.originalname, 'latin1').toString('utf8')
      res.json({
        fileName,
        storedName: req.file.filename,
        fileSize:   req.file.size,
        url:        `/talk/uploads/chat/${req.file.filename}`,  // [CHANGE 2026-06-24] uploads/chat 하위
      })
    } catch (e) {
      log.error('[upload] response error:', e)
      res.status(500).json({ error: '파일 처리 중 오류가 발생했습니다.' })
    }
  })
});


// ── 그룹 설정: 방 이름 변경 ──────────────────────────────
app.patch('/api/rooms/:roomId/name', auth, async (req, res) => {
  const { roomId } = req.params
  const { name } = req.body
  log.debug(`[room-rename] roomId=${roomId} userId=${req.user?.id} name="${name}"`)
  if (!name?.trim()) return res.status(400).json({ error: '방 이름을 입력하세요' })
  try {
    // 방 존재 + 방장 확인 (room_members 기준으로도 체크)
    const { rows: room } = await query(
      `SELECT r.id, r.name, r.created_by, r.type,
              rm.user_id AS member_check
       FROM rooms r
       LEFT JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = $2
       WHERE r.id = $1`,
      [roomId, req.user.id]
    )
    if (!room.length) return res.status(404).json({ error: '방을 찾을 수 없습니다' })

    // 그룹 방만 이름 변경 가능
    if (room[0].type !== 'group') return res.status(400).json({ error: '그룹 채팅방만 이름을 변경할 수 있습니다' })

    // 멤버가 아닌 경우
    if (!room[0].member_check) return res.status(403).json({ error: '채팅방 멤버가 아닙니다' })

    // 방장 확인 — isAdmin이면 항상 허용, 아니면 created_by 비교
    const isAdminUser = !!req.user.isAdmin
    if (!isAdminUser && room[0].created_by && String(room[0].created_by) !== String(req.user.id)) {
      return res.status(403).json({ error: '방장만 이름을 변경할 수 있습니다' })
    }

    const newName = name.trim()
    const { rows } = await query(
      'UPDATE rooms SET name=$1 WHERE id=$2 RETURNING id, name',
      [newName, roomId]
    )
    if (!rows.length) return res.status(500).json({ error: '방 이름 변경에 실패했습니다' })

    // WS 브로드캐스트 (비동기, 응답에 영향 없음)
    broadcast(roomId, { type: 'room_renamed', roomId, name: newName }).catch(() => {})
    res.json(rows[0])
  } catch (e) {
    log.error('[room rename] 오류:', e.message, e.stack)
    res.status(500).json({ error: '서버 오류가 발생했습니다: ' + e.message })
  }
})

// ── 그룹 설정: 방별 초대 내역 ────────────────────────────
app.get('/api/rooms/:roomId/invitations', auth, async (req, res) => {
  const { roomId } = req.params
  try {
    // 멤버 또는 방장만 조회 가능
    const { rows: check } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, req.user.id]
    )
    if (!check.length) return res.status(403).json({ error: '접근 불가' })
    const { rows } = await query(`
      SELECT
        i.id, i.status,
        i.created_at   AS "createdAt",
        i.responded_at AS "respondedAt",
        er.username    AS "inviterName", er.id AS "inviterId",
        ee.username    AS "inviteeName", ee.id AS "inviteeId",
        et.tenant_name AS "inviteeTenant"
      FROM invitations i
      JOIN users er ON er.id = i.inviter_id
      JOIN users ee ON ee.id = i.invitee_id
      JOIN tenants et ON et.id = ee.tenant_id
      WHERE i.room_id = $1
      ORDER BY i.created_at DESC
    `, [roomId])
    res.json(rows)
  } catch (e) { log.error('[room invitations]', e); res.status(500).json({ error: '서버 오류' }) }
})



// ── 관리자: 시스템 리소스 (CPU·디스크) ─────────────────
app.get('/api/admin/system-resources', adminAuth, async (req, res) => {
  const fs   = require('fs')
  const path = require('path')

  // ── 호스트 CPU 사용률 (/host/proc/stat) ───────────────────
  function readCpuStat() {
    try {
      const lines = fs.readFileSync('/host/proc/stat', 'utf8').split('\n')
      const cpu   = lines[0].trim().split(/\s+/).slice(1).map(Number)
      // user, nice, system, idle, iowait, irq, softirq, steal
      const idle  = cpu[3] + (cpu[4] || 0)
      const total = cpu.reduce((a, b) => a + b, 0)
      return { idle, total }
    } catch { return null }
  }

  async function getCpuUsage() {
    const s1 = readCpuStat()
    if (!s1) return 0
    await new Promise(r => setTimeout(r, 200))
    const s2 = readCpuStat()
    if (!s2) return 0
    const diffIdle  = s2.idle  - s1.idle
    const diffTotal = s2.total - s1.total
    if (diffTotal === 0) return 0
    return Math.round((1 - diffIdle / diffTotal) * 100)
  }

  // ── 호스트 메모리 (/host/proc/meminfo) ────────────────────
  function getMemory() {
    try {
      const text = fs.readFileSync('/host/proc/meminfo', 'utf8')
      const get  = (key) => {
        const m = text.match(new RegExp(key + ':\\s+(\\d+)'))
        return m ? parseInt(m[1]) : 0
      }
      const totalKB  = get('MemTotal')
      const freeKB   = get('MemFree')
      const buffers  = get('Buffers')
      const cached   = get('Cached')
      const sreclaimKB = get('SReclaimable')
      const availKB  = get('MemAvailable') || (freeKB + buffers + cached + sreclaimKB)
      const usedKB   = totalKB - availKB
      const toGB     = (kb) => Math.round(kb / 1024 / 1024 * 10) / 10
      const pct      = Math.round(usedKB / totalKB * 100)
      return {
        totalGB: toGB(totalKB), usedGB: toGB(usedKB), availGB: toGB(availKB),
        pct, status: pct >= 90 ? 'error' : pct >= 75 ? 'warning' : 'ok'
      }
    } catch { return { totalGB:0, usedGB:0, availGB:0, pct:0, status:'unknown' } }
  }

  // ── 호스트 디스크 (/host/proc/mounts + diskstats) ─────────
  function getDisk() {
    try {
      const { execSync } = require('child_process')
      // /host/proc/mounts 로 호스트 마운트 포인트 확인 후 df 실행
      // 컨테이너에서 호스트 /proc/mounts를 읽어 루트 장치 파악
      const mounts = fs.readFileSync('/host/proc/mounts', 'utf8')
      const rootLine = mounts.split('\n').find(l => l.split(' ')[1] === '/')
      const rootDev  = rootLine ? rootLine.split(' ')[0] : '/'

      // diskstats에서 해당 장치 읽기/쓰기 통계
      const diskstats = fs.readFileSync('/host/proc/diskstats', 'utf8')
      const devName   = rootDev.replace('/dev/', '').replace(/[0-9]+$/, '')
      const devLine   = diskstats.split('\n').find(l => l.includes(` ${devName} `))
      const fields    = devLine ? devLine.trim().split(/\s+/) : []
      const readMB    = fields.length > 5  ? Math.round(Number(fields[5])  * 512 / 1024 / 1024) : 0
      const writeMB   = fields.length > 9  ? Math.round(Number(fields[9])  * 512 / 1024 / 1024) : 0

      // df로 실제 사용량 확인 (컨테이너에서는 bind mount된 경우 호스트 값)
      // /proc/mounts 마운트된 경우 statfs 사용
      const out = execSync("df -k / --output=source,size,used,avail,pcent 2>/dev/null | tail -1", { timeout:3000 }).toString()
      const parts = out.trim().split(/\s+/)
      const size  = parseInt(parts[1]) || 0
      const used  = parseInt(parts[2]) || 0
      const avail = parseInt(parts[3]) || 0
      const pct   = size > 0 ? Math.round(used / size * 100) : 0
      const toGB  = (kb) => Math.round(kb / 1024 / 1024 * 10) / 10
      return {
        totalGB: toGB(size), usedGB: toGB(used), availGB: toGB(avail), pct,
        device: devName, readMB, writeMB,
        status: pct >= 90 ? 'error' : pct >= 70 ? 'warning' : 'ok'
      }
    } catch(e) {
      log.warn('[disk]', e.message)
      return { totalGB:0, usedGB:0, availGB:0, pct:0, status:'unknown' }
    }
  }

  // ── load average (/host/proc/loadavg 또는 os 모듈) ────────
  function getLoadAvg() {
    try {
      const text   = fs.readFileSync('/host/proc/stat', 'utf8')
      const os     = require('os')
      const load   = os.loadavg()  // 컨테이너 안이지만 보통 호스트 값과 동일
      const cpuCnt = os.cpus().length
      return { load1: Math.round(load[0]*100)/100,
               load5: Math.round(load[1]*100)/100,
               load15:Math.round(load[2]*100)/100,
               cores: cpuCnt }
    } catch { return { load1:0, load5:0, load15:0, cores:1 } }
  }

  // ── uptime ────────────────────────────────────────────────
  function getUptime() {
    try {
      const text = fs.readFileSync('/proc/uptime', 'utf8')
      return Math.floor(parseFloat(text.split(' ')[0]) / 3600)
    } catch { return Math.floor(require('os').uptime() / 3600) }
  }

  try {
    const [cpu, mem, disk, loadInfo] = await Promise.all([
      getCpuUsage(),
      Promise.resolve(getMemory()),
      Promise.resolve(getDisk()),
      Promise.resolve(getLoadAvg()),
    ])

    res.json({
      cpu: {
        pct:    cpu,
        cores:  loadInfo.cores,
        load1:  loadInfo.load1,
        load5:  loadInfo.load5,
        load15: loadInfo.load15,
        status: cpu >= 90 ? 'error' : cpu >= 70 ? 'warning' : 'ok',
        source: 'host',
      },
      memory: mem,
      disk,
      uptime: getUptime(),
      source: 'host_proc',
    })
  } catch (e) {
    log.error('[system-resources]', e)
    res.status(500).json({ error: '서버 오류', detail: e.message })
  }
})

// ── 관리자: 모니터링 API API ─────────────────────────────────

// ERP 동기화 로그
app.get('/api/admin/erp-sync-logs', adminAuth, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 30, 100)
  try {
    const { rows } = await query(`
      SELECT id, status, message,
             (user_new + user_updated) AS synced_count,
             erp_rows, user_new, user_updated,
             tenant_new, tenant_updated, errors,
             COALESCE(error_user_count, 0) AS error_user_count,
             started_at, finished_at
      FROM erp_sync_log
      ORDER BY started_at DESC LIMIT $1
    `, [limit])
    res.json(rows)
  } catch (e) {
    log.warn('[erp-sync-logs]', e.message)
    res.json([])
  }
})

// DB 백업 로그
app.get('/api/admin/backup-logs', adminAuth, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 20, 100)
  try {
    const { rows } = await query(`
      SELECT id, status, file_name, file_size, message, created_at
      FROM backup_log
      ORDER BY created_at DESC LIMIT $1
    `, [limit])
    res.json(rows)
  } catch (e) {
    log.warn('[backup-logs]', e.message)
    res.json([])
  }
})

// ── 관리자: ERP 동기화 로그 초기화 ──────────────────────────
app.delete('/api/admin/erp-sync-logs', adminAuth, async (req, res) => {
  try {
    const { rowCount } = await query(`DELETE FROM erp_sync_log`)
    log.debug(`[admin] ERP 동기화 로그 초기화: ${rowCount}건 삭제`)
    res.json({ ok: true, deleted: rowCount })
  } catch (e) {
    log.error('[erp-sync-logs/delete]', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// ── 관리자: DB 백업 로그 초기화 ──────────────────────────────
app.delete('/api/admin/backup-logs', adminAuth, async (req, res) => {
  try {
    const { rowCount } = await query(`DELETE FROM backup_log`)
    log.debug(`[admin] 백업 로그 초기화: ${rowCount}건 삭제`)
    res.json({ ok: true, deleted: rowCount })
  } catch (e) {
    log.error('[backup-logs/delete]', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// 오류 로그 (erp_sync_log + backup_log 에서 error 상태만)
app.get('/api/admin/error-logs', adminAuth, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 200)
  try {
    const { rows } = await query(`
      SELECT 'erp_sync' AS source, id::text, status,
             message, started_at AS created_at
      FROM erp_sync_log
      WHERE status = 'error'
      UNION ALL
      SELECT 'backup' AS source, id::text, status,
             message, created_at
      FROM backup_log
      WHERE status = 'error'
      ORDER BY created_at DESC LIMIT $1
    `, [limit])
    res.json(rows)
  } catch (e) {
    log.warn('[error-logs]', e.message)
    res.json([])
  }
})

// ERP 동기화 컨테이너 헬스 상태
app.get('/api/admin/erp-status', adminAuth, async (req, res) => {
  try {
    // erp-sync health check endpoint 호출
    const erpHost = process.env.ERP_SYNC_HOST || 'erp-sync'
    const erpPort = process.env.ERP_SYNC_PORT || '9090'
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 3000)
    const r = await fetch(`http://${erpHost}:${erpPort}/health`, { signal: controller.signal })
      .finally(() => clearTimeout(timeout))
    const data = await r.json()
    res.json({ ...data, reachable: true })
  } catch (e) {
    // health check 실패 시 DB에서 마지막 동기화 정보만 반환
    try {
      const { rows } = await query(
        'SELECT status, started_at FROM erp_sync_log ORDER BY created_at DESC LIMIT 1'
      )
      res.json({ reachable: false, lastSync: rows[0] || null })
    } catch {
      res.json({ reachable: false, lastSync: null })
    }
  }
})


// ── 관리자: postgres 디스크 통계 ────────────────────────────────
// GET /api/admin/disk-stats
// 응답: { db_list, table_list, total_bytes, total_pretty, updated_at }
app.get('/api/admin/disk-stats', adminAuth, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 15, 30)
  try {
    const [dbRes, tableRes, totalRes] = await Promise.all([
      query('SELECT db_name, size_bytes, size_pretty FROM get_db_disk_stats()'),
      query('SELECT schema_name, table_name, total_bytes, table_bytes, index_bytes, toast_bytes, total_pretty, row_estimate FROM get_table_disk_stats($1)', [limit]),
      query('SELECT total_bytes, total_pretty FROM get_total_db_size()'),
    ])
    res.json({
      db_list:     dbRes.rows,
      table_list:  tableRes.rows,
      total_bytes: totalRes.rows[0]?.total_bytes || 0,
      total_pretty:totalRes.rows[0]?.total_pretty || '—',
      updated_at:  new Date().toISOString(),
    })
  } catch (e) {
    log.warn('[disk-stats]', e.message)
    res.status(500).json({ error: 'postgres 통계 조회 실패', detail: e.message })
  }
})

// ── 관리자: ERP 개별 사용자 오류 목록 ────────────────────────────
// GET /api/admin/erp-sync-errors?sync_id=&limit=50&error_type=
// sync_id 미지정 시 최근 전체 조회
app.get('/api/admin/erp-sync-errors', adminAuth, async (req, res) => {
  const limit     = Math.min(parseInt(req.query.limit) || 50, 200)
  const syncId    = req.query.sync_id ? parseInt(req.query.sync_id) : null
  const errorType = req.query.error_type || null
  try {
    const conditions = []
    const params     = []
    let pi = 1
    if (syncId) {
      conditions.push(`sync_id = $${pi++}`)
      params.push(syncId)
    }
    if (errorType) {
      conditions.push(`error_type = $${pi++}`)
      params.push(errorType)
    }
    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''
    params.push(limit)
    const { rows } = await query(`
      SELECT
        e.id, e.sync_id, e.emp_no, e.email, e.company_id, e.company_nm,
        e.error_type, e.error_msg,
        e.created_at,
        s.started_at AS sync_started_at
      FROM erp_sync_error_log e
      LEFT JOIN erp_sync_log s ON s.id = e.sync_id
      ${where}
      ORDER BY e.created_at DESC
      LIMIT $${pi}
    `, params)
    res.json(rows)
  } catch (e) {
    log.warn('[erp-sync-errors]', e.message)
    res.json([])
  }
})

// ── 관리자: ERP 동기화 수동 실행 (erp-sync 컨테이너 API 프록시) ──
// erp-sync 컨테이너의 HTTP 서버에 요청을 전달

async function proxyErpSync(path, body, res) {
  const erpHost  = process.env.ERP_SYNC_HOST    || 'erp-sync'
  const erpPort  = process.env.ERP_SYNC_PORT    || '9090'
  const secret   = process.env.INTERNAL_SECRET  || 'talk_internal'
  try {
    const controller = new AbortController()
    const timeout    = setTimeout(() => controller.abort(), 10000)
    const r = await fetch(`http://${erpHost}:${erpPort}${path}`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-secret': secret },
      body:    JSON.stringify(body || {}),
      signal:  controller.signal,
    }).finally(() => clearTimeout(timeout))
    const data = await r.json()
    res.status(r.status).json(data)
  } catch (e) {
    if (e.name === 'AbortError') return res.status(504).json({ error: 'erp-sync 응답 없음 (타임아웃)' })
    res.status(502).json({ error: 'erp-sync 연결 실패', detail: e.message })
  }
}

// 전체 동기화
app.post('/api/admin/erp-sync/run', adminAuth, (req, res) => {
  proxyErpSync('/run', {}, res)
})

// tenant 필터 동기화 — body: { tenantIds: ["KFS"] }
app.post('/api/admin/erp-sync/run/tenant', adminAuth, (req, res) => {
  const { tenantIds } = req.body
  if (!tenantIds?.length) return res.status(400).json({ error: 'tenantIds 필요' })
  proxyErpSync('/run/tenant', { tenantIds }, res)
})

// 사번 필터 동기화 — body: { empNos: ["10234"] }
app.post('/api/admin/erp-sync/run/empno', adminAuth, (req, res) => {
  const { empNos } = req.body
  if (!empNos?.length) return res.status(400).json({ error: 'empNos 필요' })
  proxyErpSync('/run/empno', { empNos }, res)
})

// users.id 필터 동기화 — body: { userIds: ["uuid-..."] }
app.post('/api/admin/erp-sync/run/userid', adminAuth, (req, res) => {
  const { userIds } = req.body
  if (!userIds?.length) return res.status(400).json({ error: 'userIds 필요' })
  proxyErpSync('/run/userid', { userIds }, res)
})


// ── 관리자: DB 백업 수동 실행 ─────────────────────────────────
// postgres-backup 컨테이너에서 backup.sh 를 즉시 실행
app.post('/api/admin/backup/run', adminAuth, async (req, res) => {
  const backupHost = process.env.BACKUP_HOST      || 'talk-postgres-backup'
  const backupPort = process.env.BACKUP_HTTP_PORT || '9091'
  const secret     = process.env.INTERNAL_SECRET  || 'talk_internal'
  try {
    const controller = new AbortController()
    const timeout    = setTimeout(() => controller.abort(), 10000)
    const r = await fetch(`http://${backupHost}:${backupPort}/run`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-secret': secret },
      signal:  controller.signal,
    }).finally(() => clearTimeout(timeout))
    const data = await r.json()
    res.status(r.status).json(data)
  } catch (e) {
    if (e.name === 'AbortError') return res.status(504).json({ error: 'backup 서버 응답 없음 (타임아웃)' })
    res.status(502).json({ error: 'backup 서버 연결 실패', detail: e.message })
  }
})

// ── Web Push API ─────────────────────────────────────────────

// GET /api/push/vapid-key — 클라이언트가 구독 시 필요한 공개키
app.get('/api/push/vapid-key', auth, (req, res) => {
  res.json({ publicKey: VAPID_PUBLIC })
})

// POST /api/push/subscribe — 구독 정보 저장 (멀티 디바이스 지원)
// endpoint 기준 UPSERT → PC + 모바일 동시 수신 가능
app.post('/api/push/subscribe', auth, async (req, res) => {
  const { subscription } = req.body
  if (!subscription?.endpoint) return res.status(400).json({ error: '구독 정보 없음' })
  try {
    await query(
      `INSERT INTO push_subscriptions (user_id, endpoint, subscription)
       VALUES ($1, $2, $3)
       ON CONFLICT (endpoint) DO UPDATE SET subscription = $3, updated_at = now()`,
      [req.user.id, subscription.endpoint, JSON.stringify(subscription)]
    )
    res.json({ ok: true })
  } catch (e) {
    log.error('[push/subscribe]', e.message)
    res.status(500).json({ error: '저장 실패' })
  }
})

// POST /api/push/unsubscribe — 현재 기기의 구독만 해제 (다른 기기 유지)
app.post('/api/push/unsubscribe', auth, async (req, res) => {
  const { endpoint } = req.body  // 클라이언트가 sub.endpoint 전달
  try {
    if (endpoint) {
      // 특정 기기(endpoint)만 해제
      await query(
        'DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint=$2',
        [req.user.id, endpoint]
      )
    } else {
      // endpoint 없으면 해당 유저 전체 해제 (로그아웃 등)
      await query('DELETE FROM push_subscriptions WHERE user_id=$1', [req.user.id])
    }
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: '해제 실패' })
  }
})

// ── 네이티브 푸시 토큰 등록 (FCM) ─────────────────────────────
// POST /api/push/subscribe-native
// body: { token: 'fcm-token-string', platform: 'ios'|'android'|'web', deviceInfo?: {} }
//
// 같은 토큰이 다른 사용자로 이미 등록된 경우 (기기 재로그인 등) UPSERT 로 user_id 갈아끼움.
// 한 사용자가 여러 기기를 써도 OK — 토큰별로 row 생성됨.
app.post('/api/push/subscribe-native', auth, async (req, res) => {
  const { token, platform, deviceInfo } = req.body || {}
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: '토큰이 필요합니다' })
  }
  if (!['ios', 'android', 'web'].includes(platform)) {
    return res.status(400).json({ error: 'platform은 ios/android/web 중 하나' })
  }
  try {
    // [FIX 2026-06-25] 기존 ON CONFLICT(token) 은 token UNIQUE 제약이 없으면 throw → 500 → 토큰 미저장.
    //   제약 유무와 무관하게 동작하도록 UPDATE-후-없으면-INSERT (constraint-independent).
    const _di = deviceInfo ? JSON.stringify(deviceInfo) : null
    const upd = await query(
      `UPDATE push_tokens SET user_id=$1, platform=$3, device_info=$4, updated_at=NOW() WHERE token=$2`,
      [req.user.id, token, platform, _di]
    )
    if (!upd.rowCount) {
      await query(
        `INSERT INTO push_tokens (user_id, token, platform, device_info, updated_at)
         SELECT $1, $2, $3, $4, NOW()
         WHERE NOT EXISTS (SELECT 1 FROM push_tokens WHERE token=$2)`,
        [req.user.id, token, platform, _di]
      )
    }
    log.info(`[push/subscribe-native] 등록 OK user=${req.user.id} platform=${platform} token=${String(token).slice(0, 14)}…`)
    res.json({ ok: true })
  } catch (e) {
    log.error('[push/subscribe-native] 저장 실패:', e.message)
    res.status(500).json({ error: '저장 실패' })
  }
})

// ── [NEW 2026-06-13] VoIP 토큰 등록 (iOS PushKit) ─────────────────────────
// POST /api/push/subscribe-voip   body: { token }
//   Flutter callkit_service 가 발급한 VoIP 토큰을 platform='ios_voip' 로 저장.
//   (기존엔 라우트가 없어 404로 버려져 iOS 통화수신이 동작하지 않았음)
app.post('/api/push/subscribe-voip', auth, async (req, res) => {
  const { token } = req.body || {}
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: '토큰이 필요합니다' })
  }
  try {
    // [FIX 2026-06-25] ON CONFLICT(token) 제약 비존재 시 throw 방지 — UPDATE-후-없으면-INSERT.
    const upd = await query(
      `UPDATE push_tokens SET user_id=$1, platform='ios_voip', updated_at=NOW() WHERE token=$2`,
      [req.user.id, token]
    )
    if (!upd.rowCount) {
      await query(
        `INSERT INTO push_tokens (user_id, token, platform, updated_at)
         SELECT $1, $2, 'ios_voip', NOW()
         WHERE NOT EXISTS (SELECT 1 FROM push_tokens WHERE token=$2)`,
        [req.user.id, token]
      )
    }
    res.json({ ok: true })
  } catch (e) {
    log.error('[push/subscribe-voip] 저장 실패:', e.message)
    res.status(500).json({ error: '저장 실패' })
  }
})

// ── 네이티브 푸시 토큰 해제 ───────────────────────────────────
// POST /api/push/unsubscribe-native
// body: { token: 'fcm-token-string' }
//
// 토큰 미전달 시 해당 사용자의 모든 네이티브 토큰 삭제 (로그아웃 시 사용).
app.post('/api/push/unsubscribe-native', auth, async (req, res) => {
  const { token } = req.body || {}
  try {
    if (token) {
      await query(
        'DELETE FROM push_tokens WHERE user_id=$1 AND token=$2',
        [req.user.id, token]
      )
    } else {
      await query(
        'DELETE FROM push_tokens WHERE user_id=$1',
        [req.user.id]
      )
    }
    res.json({ ok: true })
  } catch (e) {
    log.error('[push/unsubscribe-native]', e.message)
    res.status(500).json({ error: '해제 실패' })
  }
})

// ── [NEW 2026-06-15] 통화 거절 REST API ──────────────────────────────────
//   배경: CallKit 거절 → Flutter _handleReject → WS 로 call_reject 송신 시
//         백그라운드/콜드스타트에서 WS 재연결 race 로 메시지 유실 → 발신측이 계속 통화중.
//   해결: HTTP POST 로 즉시 거절 — WS 재연결 대기 없이 안정 전송.
//         서버가 발신측에게 video_signal:call_reject WS 송신 + call_channels UPDATE.
// POST /api/call/reject  body: { roomId, callerId, callType? }
app.post('/api/call/reject', auth, async (req, res) => {
  try {
    log.info(`[📞 REST reject ◀ 도달] body=${JSON.stringify(req.body)} by=${req.user?.id}`)
    let { roomId, callerId, callType } = req.body || {}
    if (!roomId) {
      return res.status(400).json({ error: 'roomId required' })
    }
    const myId = req.user.id
    const callT = callType || 'voice'

    // [FIX 2026-06-15-5] callerId 누락 대비 — 백그라운드/콜드스타트 CallKit 거절 시
    //   extra.callerId 가 유실되어 발신측을 못 찾던 문제. roomId 로 진행 중 통화의
    //   caller_id 를 서버에서 직접 조회해 거절이 항상 발신측에 도달하도록 보강.
    if (!callerId) {
      const { rows: cr } = await query(
        `SELECT caller_id FROM call_channels
           WHERE room_id=$1 AND status IN ('calling','ringing')
           ORDER BY started_at DESC LIMIT 1`, [roomId]
      ).catch(() => ({ rows: [] }))
      callerId = cr[0]?.caller_id
      if (!callerId) {
        log.warn(`[📞 REST reject] caller 조회 실패(진행중 통화 없음) room=${roomId} rejectedBy=${myId}`)
        return res.json({ ok: false, reason: 'no_active_call' })
      }
      log.info(`[📞 REST reject] callerId 서버조회 → ${callerId} (room=${roomId})`)
    }

    // 1) 발신측에게 call_reject WS 송신 (온라인이면 즉시 도달)
    const sess = [...sessions.entries()].find(([_, s]) => s.userId === myId)?.[1]
    const fromName = sess
      ? cleanDisplayName(sess.displayName, sess.username)
      : (await query('SELECT username FROM users WHERE id=$1', [myId])).rows[0]?.username || '상대방'

    sendToUser(String(callerId), {
      type: 'video_signal',
      roomId,
      event: 'call_reject',
      callType: callT,
      from: myId,
      fromName,
      callerId: String(callerId),
      to: String(callerId),
    })

    // 2) call_channels UPDATE → 'rejected' + call_record 메시지 INSERT
    const { rows: ch } = await query(
      `UPDATE call_channels SET status='rejected', ended_at=NOW(), ended_by=$1
         WHERE caller_id=$2 AND room_id=$3 AND status IN ('calling','ringing')
       RETURNING id, call_type, msg_id`,
      [myId, String(callerId), roomId]
    )
    if (ch[0]?.id) {
      const channelId = ch[0].id
      const existingMsgId = ch[0].msg_id
      const crContent = JSON.stringify({
        callType: ch[0].call_type || callT, status: 'rejected', duration: 0,
        callerId: String(callerId), channelId,
      })
      if (existingMsgId) {
        await query(`UPDATE messages SET content=$1 WHERE id=$2`, [crContent, existingMsgId])
        const { rows: updMsg } = await query(
          `SELECT id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                  msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"
             FROM messages WHERE id=$1`, [existingMsgId]
        )
        if (updMsg[0]) broadcast(roomId, { type: 'call_channel_update', message: { ...updMsg[0], channelId }, channelId })
      }
    }

    log.info(`[📞 REST reject] room=${roomId} rejectedBy=${myId} caller=${callerId} callType=${callT}`)
    res.json({ ok: true })
  } catch (e) {
    log.error('[REST reject]', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── [NEW 2026-06-15-6] 통화 수락 REST API ────────────────────────────────
//   배경: 수신측이 백그라운드/딥백그라운드면 서버는 online=false 로 보고 WS 가 끊긴 상태.
//         CallKit 수락 → WS 재연결(_ensureWsReady) 대기 중 call_accept 가 유실/지연되어
//         발신측(browser)이 계속 '연결 중...' 에 멈추는 문제.
//   해결: HTTP POST 로 즉시 수락 — WS 재연결 대기 없이 발신측에 call_accept 도달.
//         서버가 발신측에게 video_signal:call_accept WS 송신 + call_channels='connected'.
// GET /api/call/active/:roomId — 그 방의 진행 중 통화 1건 조회 (DB = 진실의 원천)
//   용도: 대화방 진입/앱 포그라운드 복귀 시 클라이언트가 호출 → 활성 통화가 있고 내가 발신자가
//         아니면 A 수신 배너 자동 표시. 알림/WS 타이밍과 무관하게 누락 없이 배너 보장.
app.get('/api/call/active/:roomId', auth, async (req, res) => {
  try {
    const myId = req.user.id
    const { roomId } = req.params
    if (!roomId) return res.status(400).json({ error: 'roomId required' })
    const { rows } = await query(
      `SELECT id, room_id AS "roomId", caller_id AS "callerId", callee_id AS "calleeId",
              call_type AS "callType", status, started_at AS "startedAt", msg_id AS "msgId"
         FROM call_channels
        WHERE room_id=$1
          AND (
            (status IN ('calling','ringing') AND started_at > NOW() - interval '2 minutes')
            OR (status='connected' AND EXISTS (
                  SELECT 1 FROM video_sessions vs
                   WHERE vs.room_id=call_channels.room_id AND vs.status='active'
                     AND vs.started_at > NOW() - interval '2 minutes'))
          )
        ORDER BY started_at DESC LIMIT 1`,
      [roomId]
    ).catch(() => ({ rows: [] }))
    const ch = rows[0]
    if (!ch) return res.json({ active: false })
    let callerName = ''
    try {
      const { rows: u } = await query(`SELECT username FROM users WHERE id=$1`, [ch.callerId])
      callerName = u[0]?.username || ''
    } catch (_) {}
    return res.json({
      active   : true,
      roomId   : ch.roomId,
      callerId : ch.callerId,
      calleeId : ch.calleeId,
      callType : ch.callType,
      status   : ch.status,
      callerName,
      isCaller : ch.callerId === myId,
    })
  } catch (e) {
    log.warn(`[call/active] 조회 실패: ${e.message}`)
    return res.json({ active: false })
  }
})

// GET /api/call/active-rooms — 내가 속한 방 중 진행 중 통화가 있는 방(통화/강의 구분)
//   채팅 목록 '통화중'/'강의중' 배지를 DB 기준으로 정정(앱 종료 등으로 종료 메시지를 놓쳐
//   배지가 남는 sticky 문제 제거). 진입/로드/복귀 시 클라이언트가 호출해 Set 을 통째로 교체.
app.get('/api/call/active-rooms', auth, async (req, res) => {
  try {
    const myId = req.user.id
    const { rows } = await query(
      `SELECT cc.room_id AS "roomId",
              MAX(CASE WHEN cc.call_type='lecture' THEN 1 ELSE 0 END) AS is_lecture
         FROM call_channels cc
         JOIN room_members rm ON rm.room_id=cc.room_id AND rm.user_id=$1
        WHERE (
            (cc.status IN ('calling','ringing') AND cc.started_at > NOW() - interval '2 minutes')
            OR (cc.status='connected' AND EXISTS (
                  SELECT 1 FROM video_sessions vs
                   WHERE vs.room_id=cc.room_id AND vs.status='active'
                     AND vs.started_at > NOW() - interval '2 minutes'))
          )
        GROUP BY cc.room_id`,
      [myId]
    ).catch(() => ({ rows: [] }))
    const call = [], lecture = []
    for (const r of rows) {
      if (Number(r.is_lecture) === 1) lecture.push(r.roomId)
      else call.push(r.roomId)
    }
    return res.json({ call, lecture })
  } catch (e) {
    log.warn(`[call/active-rooms] 조회 실패: ${e.message}`)
    return res.json({ call: [], lecture: [] })
  }
})

// POST /api/call/accept  body: { roomId, callerId?, callType? }
app.post('/api/call/accept', auth, async (req, res) => {
  try {
    log.info(`[📞 REST accept ◀ 도달] body=${JSON.stringify(req.body)} by=${req.user?.id}`)
    let { roomId, callerId, callType } = req.body || {}
    if (!roomId) {
      return res.status(400).json({ error: 'roomId required' })
    }
    const myId = req.user.id
    const callT = callType || 'voice'

    // callerId 누락 대비 — roomId 로 진행 중 통화의 발신자 조회
    if (!callerId) {
      const { rows: cr } = await query(
        `SELECT caller_id FROM call_channels
           WHERE room_id=$1 AND status IN ('calling','ringing','connected')
           ORDER BY started_at DESC LIMIT 1`, [roomId]
      ).catch(() => ({ rows: [] }))
      callerId = cr[0]?.caller_id
      if (!callerId) {
        log.warn(`[📞 REST accept] caller 조회 실패(진행중 통화 없음) room=${roomId} acceptedBy=${myId}`)
        return res.json({ ok: false, reason: 'no_active_call' })
      }
      log.info(`[📞 REST accept] callerId 서버조회 → ${callerId} (room=${roomId})`)
    }

    const fromName = (await query('SELECT username FROM users WHERE id=$1', [myId])).rows[0]?.username || '참가자'
    const sess = [...sessions.entries()].find(([_, s]) => s.userId === myId)?.[1]
    const displayName = sess ? cleanDisplayName(sess.displayName, sess.username) : fromName

    // 1) 발신측에게 call_accept WS 송신 (온라인이면 즉시 → '연결 중' 해소)
    sendToUser(String(callerId), {
      type: 'video_signal',
      roomId,
      event: 'call_accept',
      callType: callT,
      from: myId,
      fromName: displayName,
    })

    // [FIX 2026-06-19] 발신측 통화대기음(ringback) 정지 트리거.
    //   웹 발신자는 'call_accepted_sync' 메시지를 받아야 ringtone 을 멈춘다(at:callAccepted).
    //   기존엔 WS 수락 경로(video_signal)에서만 보내고 REST accept 에선 누락 → 수락 후에도
    //   browser 연결음이 안 끊기던 문제. REST accept 에서도 동일하게 발신자에게 전송한다.
    sendToUser(String(callerId), {
      type: 'call_accepted_sync',
      roomId,
      acceptedBy: myId,
      acceptedByName: displayName,
    })

    // 2) 수신자 상태 'in_call' + call_channels='connected'
    _setUserStatus(myId, callT === 'lecture' ? 'in_lecture' : 'in_call')
    await query(
      `UPDATE call_channels
         SET status='connected', connected_at=COALESCE(connected_at, NOW()),
             callee_id=COALESCE(callee_id, $1::uuid),
             participants=participants || $2::jsonb
       WHERE room_id=$3 AND caller_id=$4 AND status IN ('calling','ringing','connected')`,
      [myId, JSON.stringify([{ id: myId, joinedAt: new Date().toISOString() }]), roomId, String(callerId)]
    ).catch(e => log.warn('[REST accept] channel update:', e.message))

    log.info(`[📞 REST accept] room=${roomId} acceptedBy=${myId} caller=${callerId} callType=${callT}`)
    res.json({ ok: true })
  } catch (e) {
    log.error('[REST accept]', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── [NEW 2026-06-16] 토큰 기반 거절 (인증 없음) ──────────────────────────
//   Android killed 상태에서 네이티브 BroadcastReceiver 가 호출. rejectToken 으로 자기검증.
//   body: { rejectToken }  — roomId/calleeId 는 토큰 안에 들어있다.
app.post('/api/call/reject-token', async (req, res) => {
  try {
    const { rejectToken } = req.body || {}
    const payload = verifyRejectToken(rejectToken)
    if (!payload) {
      log.warn('[📞 reject-token] 검증 실패(만료/위조)')
      return res.status(401).json({ error: 'invalid token' })
    }
    const roomId = payload.r
    const myId   = payload.c // callee(거절한 사람)

    // call_channels 에서 진행 중 통화의 발신자 조회
    const { rows: cr } = await query(
      `SELECT caller_id, call_type FROM call_channels
         WHERE room_id=$1 AND status IN ('calling','ringing')
         ORDER BY started_at DESC LIMIT 1`, [roomId]
    ).catch(() => ({ rows: [] }))
    const callerId = cr[0]?.caller_id
    const callT = cr[0]?.call_type || 'voice'
    if (!callerId) {
      log.info(`[📞 reject-token] 진행중 통화 없음 room=${roomId}`)
      return res.json({ ok: false, reason: 'no_active_call' })
    }

    // 발신측에 거절 전달
    sendToUser(String(callerId), {
      type: 'video_signal', roomId, event: 'call_reject',
      callType: callT, from: myId, callerId, to: callerId,
    })

    // call_channels 종료 + ended 메시지 갱신
    try {
      const { rows: ch } = await query(
        `UPDATE call_channels SET status='ended', ended_at=NOW()
           WHERE room_id=$1 AND caller_id=$2 AND status IN ('calling','ringing')
         RETURNING msg_id, id, started_at`, [roomId, String(callerId)]
      )
      if (ch[0] && ch[0].msg_id) {
        const dur = Math.max(0, Math.round((Date.now() - new Date(ch[0].started_at).getTime()) / 1000))
        const { rows: um } = await query(
          `UPDATE messages SET content=$1 WHERE id=$2 RETURNING *`,
          [JSON.stringify({ kind: 'call', status: 'rejected', callType: callT, duration: dur }), ch[0].msg_id]
        ).catch(() => ({ rows: [] }))
        if (um[0]) broadcast(roomId, { type: 'call_channel_update', message: { ...um[0], channelId: ch[0].id }, channelId: ch[0].id })
      }
    } catch (e) { log.warn('[📞 reject-token] channel/ended 갱신:', e.message) }

    log.info(`[📞 reject-token ✓] room=${roomId} rejectedBy=${myId} → caller=${callerId} 거절 전달`)
    res.json({ ok: true })
  } catch (e) {
    log.error('[📞 reject-token]', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Web Push 발송 헬퍼 ────────────────────────────────────────
// [FIX] 멀티 디바이스: 해당 유저의 모든 구독에 발송
// [FIX] TTL + urgency 설정으로 오프라인 기기 대기 전달 지원
// ── [NEW 2026-06-13] 통화 전용 푸시 — "알림" 대신 "네이티브 통화수신 화면(CallKit)" 트리거 ──
//   Android : data-only FCM(type:'call', notification 블록 X) → fcm_service 백그라운드 핸들러
//             → CallKitService.showIncomingFromData → 전체화면 수신 UI
//   iOS     : PushKit VoIP 푸시 → AppDelegate didReceiveIncomingPush → showCallkitIncoming
//   Web     : CallKit 불가 → 일반 web-push 통화 알림
//   ⚠️ Android 는 notification 블록이 있으면 OS가 트레이 알림만 띄우고 bg 핸들러를 호출하지 않으므로
//      반드시 data-only 로 보낸다. (메시지/일반 알림용 sendPush 와 분리)
// ── [NEW 2026-06-16] 거절 전용 단기 토큰 ───────────────────────────────
//   Android 앱 종료(killed) 상태에서 CallKit 거절 시 Flutter 가 못 깨어나므로,
//   네이티브 BroadcastReceiver 가 access token 없이 거절을 보낼 수 있게 한다.
//   푸시에 실어 보낸 rejectToken 을 그대로 되돌려받아 검증(서명+만료) 후 거절 처리.
function makeRejectToken(roomId, calleeId) {
  const body = Buffer.from(JSON.stringify({
    r: String(roomId), c: String(calleeId || ''), e: Date.now() + 120000, // 2분 유효
  })).toString('base64url')
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url')
  return `${body}.${sig}`
}
function verifyRejectToken(token) {
  try {
    const [body, sig] = String(token || '').split('.')
    if (!body || !sig) return null
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url')
    if (sig !== expected) return null
    const obj = JSON.parse(Buffer.from(body, 'base64url').toString())
    if (!obj.e || Date.now() > obj.e) return null
    return obj // { r: roomId, c: calleeId, e: exp }
  } catch { return null }
}

async function sendCallPush(userId, { roomId, callerId, callerName, callType, isGroup }) {
  const callId = callIdForRoom(roomId)
  const label  = callType === 'lecture' ? '강의' : callType === 'video' ? '영상통화' : '음성통화'
  // [FIX 2026-06-25] 그룹 여부는 방 타입으로 확정(클라이언트 전달값 무시) — 1:1 'group_call_invite' 오표기 방지.
  // [CHANGE 2026-06-27] 알림 표시명 = 대화방명(없으면 발신자명) — 모든 통화 알림 대화방명 기준.
  let roomName = ''
  try {
    const rt = await query(`SELECT type, name FROM rooms WHERE id=$1`, [roomId])
    if (rt.rows[0]) { isGroup = (rt.rows[0].type === 'group'); roomName = (rt.rows[0].name || '').trim() }
  } catch (e) { log.warn('[callpush] room type/name 조회 실패:', e.message) }
  const notifyName = roomName || callerName || '대화방'
  // [FIX 2026-06-25] 수신자가 이미 이 방 통화/강의 세션에 들어와 있으면 푸시 생략 → 통화창 위 알림배너 방지.
  try {
    const _cur = activeMediaSessions.get(String(userId))
    if (_cur && _cur.roomId === roomId) {
      log.info(`[callpush] target=${userId} 이미 room=${roomId} 세션 활성 — 푸시 생략(배너 방지)`)
      return
    }
  } catch {}
  const dataCommon = {
    type:       'call',
    callId,                               // ★ Flutter/AppDelegate 와 동일 세션 id
    roomId:     String(roomId),
    roomName:   String(notifyName || ''), // [NEW 2026-06-27] 알림 표시명(대화방명)
    callerId:   String(callerId || ''),
    callerName: String(callerName || ''),
    callType:   String(callType || 'voice'),
    isGroup:    isGroup ? 'true' : 'false',
    rejectToken: makeRejectToken(roomId, userId),  // [NEW 2026-06-16] killed 거절용
  }

  let tokens = []
  try {
    const r = await query(`SELECT id, token, platform FROM push_tokens WHERE user_id=$1`, [userId])
    tokens = r.rows
  } catch (e) { log.warn('[callpush] token 조회 실패:', e.message) }

  const androidTokens = tokens.filter(t => t.platform === 'android')
  const voipTokens    = tokens.filter(t => t.platform === 'ios_voip')
  // [NEW 2026-06-25] iOS 일반 FCM 토큰 — CallKit 제거(VoIP off) 후 통화도 '일반 알림'으로 전달.
  const iosTokens     = tokens.filter(t => t.platform === 'ios')
  // [DEBUG 2026-06-19] 수신자 플랫폼별 토큰 진단 — killed 상태 수신알림 누락 추적.
  //   android=0 → Android 토큰 미등록 / ios_voip=0 → iOS VoIP 토큰 미등록(=killed 통화 불가)
  log.info(`[callpush] target=${userId} tokens: android=${androidTokens.length} `
    + `ios_voip=${voipTokens.length} web=${tokens.filter(t => t.platform === 'web').length} `
    + `etc=${tokens.filter(t => !['android','ios_voip','web'].includes(t.platform)).map(t => t.platform).join(',')} `
    + `(total=${tokens.length}) fcmReady=${fcmReady} apnVoipReady=${!!(apnVoip && apnLib)}`)
  const tasks = []

  // (1) Android — data-only FCM
  if (fcmReady && androidTokens.length) {
    tasks.push((async () => {
      try {
        const resp = await firebaseAdmin.messaging().sendEachForMulticast({
          tokens: androidTokens.map(t => t.token),
          data: dataCommon,
          android: { priority: 'high', ttl: 30000 }, // 즉시 깨우기 + 30초만 유효
        })
        // [DEBUG 2026-06-15] FCM 응답 진단 — 디바이스 도달 여부 즉시 확인
        log.info(`[callpush/android resp] sent=${resp.successCount}/${androidTokens.length} failed=${resp.failureCount} room=${roomId}`)
        resp.responses.forEach((rr, i) => {
          if (!rr.success) {
            log.warn(`[callpush/android] token[${i}] FAILED: code=${rr.error?.code} message=${rr.error?.message}`)
          }
        })
        const dead = []
        resp.responses.forEach((rr, i) => {
          const code = rr.error?.code || ''
          if (!rr.success && (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token' ||
            code === 'messaging/invalid-argument')) dead.push(androidTokens[i].id)
        })
        if (dead.length) await query('DELETE FROM push_tokens WHERE id = ANY($1::int[])', [dead]).catch(() => {})
      } catch (e) { log.warn('[callpush/android]', e.message) }
    })())
  }

  // (2) iOS — [CHANGE 2026-06-25] CallKit 제거 결정: VoIP(PushKit→CallKit) 발송 중단.
  //   대신 iOS 일반 FCM 'alert' 알림으로 전달 → 백그라운드/종료 시 OS가 일반 배너로 표시(CallKit 아님).
  //   탭하면 data(callId/roomId/callType…) 로 통화창 라우팅. 포그라운드는 WS call_invite 가 담당.
  if (fcmReady && iosTokens.length) {
    tasks.push((async () => {
      try {
        const isLec = callType === 'lecture'
        const titleStr = notifyName
        const bodyStr  = isLec ? '원격강의에 초대되었습니다' : (isGroup ? '그룹 통화에 초대되었습니다' : '통화를 요청하였습니다')
        const resp = await firebaseAdmin.messaging().sendEachForMulticast({
          tokens: iosTokens.map(t => t.token),
          notification: { title: titleStr, body: bodyStr },
          data: dataCommon,                                   // 문자열 전용 — 탭 라우팅/거절용
          apns: {
            headers: { 'apns-priority': '10', 'apns-push-type': 'alert' },
            payload: { aps: { sound: 'allam.caf', 'mutable-content': 1 } },
          },
        })
        log.info(`[callpush/ios-alert resp] sent=${resp.successCount}/${iosTokens.length} failed=${resp.failureCount} room=${roomId}`)
        const dead = []
        resp.responses.forEach((rr, i) => {
          const code = rr.error?.code || ''
          if (!rr.success && (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token' ||
            code === 'messaging/invalid-argument')) dead.push(iosTokens[i].id)
          else if (!rr.success) log.warn(`[callpush/ios-alert] token[${i}] FAILED: ${code} ${rr.error?.message}`)
        })
        if (dead.length) await query('DELETE FROM push_tokens WHERE id = ANY($1::int[])', [dead]).catch(() => {})
      } catch (e) { log.warn('[callpush/ios-alert]', e.message) }
    })())
  }
  // [DISABLED 2026-06-25] iOS VoIP(PushKit) — CallKit 수신화면을 띄워 제거 대상. 위 일반 알림으로 대체.
  //   (되돌리려면 이 블록 복원 + 위 iOS alert 블록 제거)
  //   기존: apnVoip.send(note(pushType:'voip'), voipTokens) → AppDelegate PushKit → CallKit

  // (3) Web(PWA) — CallKit 불가 → 일반 통화 알림
  tasks.push(sendWebPushForCall(userId, {
    title: notifyName,
    body:  isGroup ? `${label} 초대 — 통화에 참여해보세요!` : `${label} 초대 — 통화에 응답해보세요!`,
    tag:   `call-invite-${roomId}`,
    url:   '/chat',
  }))

  await Promise.allSettled(tasks)
}

// Web Push 전용(통화) — sendPush 의 web 블록과 동일 로직
async function sendWebPushForCall(userId, payload) {
  try {
    const { rows } = await query(
      'SELECT endpoint, subscription FROM push_subscriptions WHERE user_id=$1', [userId])
    if (!rows.length) return
    await Promise.allSettled(rows.map(async (row) => {
      const sub = typeof row.subscription === 'string' ? JSON.parse(row.subscription) : row.subscription
      try {
        await webpush.sendNotification(sub, JSON.stringify(payload),
          { TTL: 30, urgency: 'high', topic: payload.tag })
      } catch (e) {
        if (e.statusCode === 410 || e.statusCode === 404) {
          await query('DELETE FROM push_subscriptions WHERE endpoint=$1', [row.endpoint]).catch(() => {})
        }
      }
    }))
  } catch (e) { log.error('[callpush/web]', e.message) }
}

async function sendPush(userId, payload) {
  // (1) Web Push (브라우저/PWA) — 기존 로직 그대로
  const webPushPromise = (async () => {
    try {
      const { rows } = await query(
        'SELECT endpoint, subscription FROM push_subscriptions WHERE user_id=$1',
        [userId]
      )
      if (!rows.length) return

      await Promise.allSettled(
        rows.map(async (row) => {
          const sub = typeof row.subscription === 'string'
            ? JSON.parse(row.subscription)
            : row.subscription
          try {
            await webpush.sendNotification(
              sub,
              JSON.stringify(payload),
              {
                TTL:     86400,        // 24시간 대기 (오프라인 기기 재접속 시 수신)
                urgency: 'normal',     // 'very-low' | 'low' | 'normal' | 'high'
                topic:   payload.tag,  // 동일 tag는 최신 1건만 유지 (중복 방지)
              }
            )
          } catch (e) {
            if (e.statusCode === 410 || e.statusCode === 404) {
              // 구독 만료 또는 무효 — 해당 endpoint만 삭제
              await query(
                'DELETE FROM push_subscriptions WHERE endpoint=$1',
                [row.endpoint]
              ).catch(() => {})
            }
          }
        })
      )
    } catch (e) {
      log.error('[push/sendPush/web]', e.message)
    }
  })()

  // (2) FCM (네이티브 Android/iOS) — 신규 추가
  const fcmPromise = (async () => {
    if (!fcmReady) { log.warn(`[push] user=${userId} FCM 건너뜀 — fcmReady=false (FIREBASE_SA_KEY 미설정?)`); return }
    try {
      const { rows } = await query(
        // [FIX 2026-06-25] ios_voip(PushKit/APNs 토큰)는 FCM 비호환 → 제외(보내면 invalid-argument 실패).
        `SELECT id, token, platform FROM push_tokens WHERE user_id=$1 AND platform <> 'ios_voip'`,
        [userId]
      )
      if (!rows.length) { log.warn(`[push] user=${userId} FCM 건너뜀 — 등록된 push_tokens 없음(앱 토큰 미등록)`); return }
      // [DIAG 2026-06-25] 알림 미수신 추적 — 발송 시도/플랫폼별 토큰 수 가시화.
      {
        const _byPlat = rows.reduce((a, r) => { a[r.platform] = (a[r.platform] || 0) + 1; return a }, {})
        log.info(`[push] user=${userId} type=${payload.type || ''} FCM 발송시도 tokens=${rows.length} ${JSON.stringify(_byPlat)}`)
      }

      const tokens   = rows.map(r => r.token)
      const tokenIds = rows.map(r => r.id)

      // FCM multicast — 최대 500개 토큰까지 한 번에
      // [2026-06-12] 통화 푸시는 data-only(알림 블록 없음) + 고우선순위로 보내야
      //   Flutter 백그라운드 핸들러가 직접 CallKit 수신화면을 띄울 수 있다. 그 외는 기존 알림 방식.
      const isCall = payload.type === 'call'
      const message = {
        tokens,
        ...(isCall ? {} : {
          notification: {
            title: payload.title || '',
            body:  payload.body  || '',
          },
        }),
        // data 페이로드는 문자열만 허용 — 객체는 클라이언트에서 파싱
        data: {
          ...(payload.tag    ? { tag:    String(payload.tag) } : {}),
          ...(payload.url    ? { url:    String(payload.url) } : {}),
          ...(payload.roomId ? { roomId: String(payload.roomId) } : {}),
          ...(payload.type   ? { type:   String(payload.type) } : {}),
          // [2026-06-12] 통화 푸시(type:'call') — Flutter CallKit(showIncomingFromData)가 읽는 필드
          ...(payload.callType   ? { callType:   String(payload.callType) } : {}),
          ...(payload.callerName ? { callerName: String(payload.callerName) } : {}),
          ...(payload.callerId   ? { callerId:   String(payload.callerId) } : {}),
          ...(payload.channelId  ? { channelId:  String(payload.channelId) } : {}),
          ...(payload.isGroup !== undefined ? { isGroup: String(payload.isGroup) } : {}),
          // [FIX 2026-06-19] killed 상태 '거절'용 토큰 — 누락 시 백그라운드 거절이 무시됨(거절 안 먹는 버그)
          ...(payload.rejectToken ? { rejectToken: String(payload.rejectToken) } : {}),
          // data-only 통화 푸시는 표시용 title/body 도 data 에 동봉
          ...(isCall ? { title: String(payload.title || ''), body: String(payload.body || '') } : {}),
        },
        android: {
          priority: 'high',
          ...(isCall ? {} : {
            notification: {
              channelId: 'at_chat_v2',    // 앱(local_notification_service)이 생성하는 채널과 동일해야 함
              sound:     'allam',         // res/raw/allam (확장자 없이) — 채널 미존재 단말 fallback
              tag:       payload.tag,
            },
          }),
        },
        apns: isCall
          ? {
              // iOS 백그라운드 data 푸시(깨우기). killed 상태 CallKit 는 VoIP(PushKit) 필요 — 별도 작업.
              headers: { 'apns-push-type': 'background', 'apns-priority': '5' },
              payload: { aps: { 'content-available': 1 } },
            }
          : {
              headers: {
                'apns-priority': '10',
                ...(payload.tag ? { 'apns-collapse-id': String(payload.tag).slice(0, 64) } : {}),
              },
              payload: {
                aps: {
                  sound: 'allam.caf',       // iOS 번들의 allam.caf (확장자 포함)
                  'mutable-content': 1,
                },
              },
            },
      }

      const resp = await firebaseAdmin.messaging().sendEachForMulticast(message)
      // [DIAG 2026-06-25] 발송 결과 — 성공/실패 수 + 실패 사유 가시화.
      log.info(`[push] user=${userId} type=${payload.type || ''} FCM 결과 sent=${resp.successCount}/${tokens.length} failed=${resp.failureCount}`)
      resp.responses.forEach((r, i) => {
        if (!r.success) log.warn(`[push] user=${userId} token[${i}] 실패: ${r.error?.code} ${r.error?.message}`)
      })

      // 무효 토큰 정리
      const invalidIds = []
      resp.responses.forEach((r, idx) => {
        if (!r.success) {
          const code = r.error?.code || ''
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token' ||
            code === 'messaging/invalid-argument'
          ) {
            invalidIds.push(tokenIds[idx])
          }
        }
      })
      if (invalidIds.length) {
        await query(
          'DELETE FROM push_tokens WHERE id = ANY($1::int[])',
          [invalidIds]
        ).catch(() => {})
        log.debug(`[fcm] 무효 토큰 ${invalidIds.length}개 정리`)
      }
    } catch (e) {
      log.error('[push/sendPush/fcm]', e.message)
    }
  })()

  // 둘 다 동시 실행 — 한쪽 실패가 다른 쪽을 막지 않음
  await Promise.allSettled([webPushPromise, fcmPromise])
}

async function sendPushToAdmins(payload) {
  try {
    const { rows } = await query(
      `SELECT DISTINCT ps.user_id
       FROM push_subscriptions ps
       JOIN users u ON u.id = ps.user_id
       WHERE u.is_admin = true`
    )
    await Promise.allSettled(rows.map(r => sendPush(r.user_id, payload)))
  } catch (e) {
    log.error('[push/admins]', e.message)
  }
}

// ── ERP Alert (erp-sync → 관리자 WS + Push) ──────────────────
// erp-sync 컨테이너에서 동기화 완료 후 호출
// 내부망 전용 — INTERNAL_SECRET 헤더로 간단 인증
app.post('/api/internal/erp-alert', async (req, res) => {
  const secret = req.headers['x-internal-secret']
  if (secret !== (process.env.INTERNAL_SECRET || 'talk_internal')) {
    return res.status(403).json({ error: 'forbidden' })
  }
  const { errorCount, syncId } = req.body
  if (!errorCount || errorCount <= 0) return res.json({ ok: true, skipped: true })

  const payload = { type: 'erp_alert', errorCount, syncId }

  // WS: 접속 중인 관리자에게 실시간 전송
  wss.clients.forEach(c => {
    if (c.readyState !== WebSocket.OPEN) return
    const sess = sessions.get(c)
    if (sess?.isAdmin) c.send(JSON.stringify(payload))
  })

  // Web Push: 오프라인 관리자에게도 발송
  await sendPushToAdmins({
    title: 'ERP 동기화 오류',
    body:  `오류 ${errorCount}건 발생 — 모니터링 탭을 확인해주세요`,
    tag:   'erp-alert',
    url:   '/ADMIN',
  })

  res.json({ ok: true, errorCount })
})


 
// ── RMS Internal API ──────────────────────────────────────────
// rms-docker 전용 — INTERNAL_SECRET 헤더로 간단 인증
 
function checkRmsSecret(req, res) {
  const secret = req.headers['x-internal-secret']
  if (secret !== (process.env.INTERNAL_SECRET || 'talk_internal')) {
    res.status(403).json({ error: 'forbidden' })
    return false
  }
  return true
}
 
// ── GET /api/internal/messages ────────────────────────────────
// 쿼리 파라미터:
//   date_from, date_to  — 날짜 범위 (YYYY-MM-DD)
//   employee_name       — 발신자 이름 검색
//   tenant_id           — 테넌트 필터 (users.tenant_id 경유)
//   msg_type            — 'voice' | 'chat' | '' (전체)
//   keyword             — content 검색
//   page, limit
app.get('/api/internal/messages', async (req, res) => {
  if (!checkRmsSecret(req, res)) return
 
  const {
    date_from, date_to, employee_name, tenant_id,
    msg_type, keyword,
    page = 1, limit = 20,
  } = req.query
  const offset = (page - 1) * limit
 
  const conds  = []
  const params = []
 
  if (date_from) {
    params.push(date_from + ' 00:00:00')
    conds.push(`m.created_at >= $${params.length}`)
  }
  if (date_to) {
    params.push(date_to + ' 23:59:59')
    conds.push(`m.created_at <= $${params.length}`)
  }
  if (employee_name) {
    params.push(`%${employee_name}%`)
    conds.push(`m.sender_name ILIKE $${params.length}`)
  }
  if (keyword) {
    params.push(`%${keyword}%`)
    conds.push(`m.content ILIKE $${params.length}`)
  }
  if (msg_type === 'voice') {
    conds.push(`m.msg_type = 'voice'`)
  } else if (msg_type === 'chat') {
    conds.push(`m.msg_type != 'voice'`)
  }
  if (tenant_id) {
    // sender_tenant_name 으로 필터 (messages에 저장됨)
    params.push(tenant_id)
    conds.push(`UPPER(SPLIT_PART(m.sender_name, '@', 2)) = UPPER($${params.length})`)
    // 또는 users JOIN 방식:
    // params.push(tenant_id)
    // conds.push(`EXISTS (
    //   SELECT 1 FROM users u JOIN tenants t ON t.id=u.tenant_id
    //   WHERE u.id=m.sender_id AND UPPER(t.tenant_id)=UPPER($${params.length})
    // )`)
  }
 
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : ''
 
  try {
    const { rows } = await query(
      `SELECT m.id,
              m.room_id      AS "roomId",
              r.name         AS "channelName",
              m.sender_id    AS "senderId",
              m.sender_name  AS "employeeName",
              m.sender_tenant_name AS "tenantName",
              m.msg_type     AS type,
              m.content,
              m.file_name    AS "fileName",
              m.file_size    AS "fileSize",
              m.file_url     AS "fileUrl",
              m.created_at   AS "createdAt"
       FROM messages m
       LEFT JOIN rooms r ON r.id = m.room_id
       ${where}
       ORDER BY m.created_at DESC
       LIMIT $${params.length+1} OFFSET $${params.length+2}`,
      [...params, limit, offset]
    )
 
    const { rows: cnt } = await query(
      `SELECT COUNT(*) AS total FROM messages m ${where}`,
      params
    )
 
    // rms recordings.js 호환 포맷으로 변환
    const data = rows.map(r => ({
      id:           String(r.id),
      channel_name: r.channelName,
      employee_name: r.employeeName,
      tenant_name:  r.tenantName,
      type:         r.type === 'voice' ? 'voice' : 'chat',
      content:      r.content,
      file_name:    r.fileName,
      file_url:     r.fileUrl,
      created_at:   r.createdAt,
      status:       'done',
    }))
 
    res.json({ data, total: parseInt(cnt[0].total), page: +page })
  } catch (e) {
    log.error('[internal/messages]', e.message)
    res.status(500).json({ error: '서버 오류' })
  }
})
 
 
// ── GET /api/internal/recordings ─────────────────────────────
// 음성녹취 목록 (talk-docker 자체 녹취)
// 쿼리 파라미터: date_from, date_to, room_id, employee_name, tenant_id, page, limit
app.get('/api/internal/recordings', async (req, res) => {
  if (!checkRmsSecret(req, res)) return
 
  const {
    date_from, date_to, room_id, employee_name, tenant_id,
    page = 1, limit = 20,
  } = req.query
  const offset = (page - 1) * limit
 
  const conds  = []
  const params = []
 
  if (date_from) {
    params.push(date_from + ' 00:00:00')
    conds.push(`rc.started_at >= $${params.length}`)
  }
  if (date_to) {
    params.push(date_to + ' 23:59:59')
    conds.push(`rc.started_at <= $${params.length}`)
  }
  if (room_id) {
    params.push(room_id)
    conds.push(`rc.room_id = $${params.length}`)
  }
  if (employee_name) {
    params.push(`%${employee_name}%`)
    conds.push(`u.username ILIKE $${params.length}`)
  }
  if (tenant_id) {
    params.push(tenant_id)
    conds.push(`UPPER(t.tenant_id) = UPPER($${params.length})`)
  }
 
  const where = conds.length
    ? 'WHERE ' + conds.join(' AND ')
    : ''
 
  try {
    const { rows } = await query(
      `SELECT rc.id,
              rc.room_id     AS "roomId",
              r.name         AS "channelName",
              rc.file_name   AS "fileName",
              rc.file_size   AS "fileSize",
              rc.duration_sec AS "durationSec",
              rc.started_at  AS "startedAt",
              rc.created_at  AS "createdAt",
              rc.recorded_by AS "recordedBy",
              u.username     AS "employeeName",
              t.tenant_id    AS "tenantId"
       FROM recordings rc
       LEFT JOIN rooms   r ON r.id = rc.room_id
       LEFT JOIN users   u ON u.id = rc.recorded_by
       LEFT JOIN tenants t ON t.id = u.tenant_id
       ${where}
       ORDER BY rc.started_at DESC
       LIMIT $${params.length+1} OFFSET $${params.length+2}`,
      [...params, limit, offset]
    )
 
    const { rows: cnt } = await query(
      `SELECT COUNT(*) AS total
       FROM recordings rc
       LEFT JOIN users   u ON u.id = rc.recorded_by
       LEFT JOIN tenants t ON t.id = u.tenant_id
       ${where}`,
      params
    )
 
    const _fmt = (sec) => {
      if (!sec) return '—'
      return `${Math.floor(sec/60)}분${String(sec%60).padStart(2,'0')}초`
    }
 
    const data = rows.map(r => ({
      id:            String(r.id),
      type:          'voice',
      channel_name:  r.channelName,
      employee_name: r.employeeName,
      tenant_id:     r.tenantId,
      file_name:     r.fileName,
      file_size:     r.fileSize,
      duration_sec:  r.durationSec || 0,
      duration:      _fmt(r.durationSec),
      start_time:    r.startedAt,
      created_at:    r.createdAt,
      status:        'done',
    }))
 
    res.json({ data, total: parseInt(cnt[0].total), page: +page })
  } catch (e) {
    log.error('[internal/recordings]', e.message)
    res.status(500).json({ error: '서버 오류' })
  }
})
 
 
// ── GET /api/internal/recordings/:id/stream ───────────────────
// 음성녹취 파일 스트리밍 (복호화 후 전송)
app.get('/api/internal/recordings/:id/stream', async (req, res) => {
  if (!checkRmsSecret(req, res)) return
 
  const { id } = req.params
 
  try {
    const { rows } = await query(
      `SELECT rc.file_path, rc.file_name, rc.encrypted, u.tenant_id AS user_tenant_id
       FROM recordings rc
       LEFT JOIN users u ON u.id = rc.recorded_by
       WHERE rc.id = $1`,
      [id]
    )
    if (!rows.length) return res.status(404).json({ error: '파일 없음' })
 
    const rec = rows[0]
    if (!rec.file_path) return res.status(404).json({ error: '파일 경로 없음' })
 
    const fullPath = path.isAbsolute(rec.file_path)
      ? rec.file_path
      : path.join(__dirname, rec.file_path)
 
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: '파일이 서버에 없음' })
    }
 
    log.info(`[internal/recordings/stream] id=${id} path=${fullPath} encrypted=${rec.encrypted}`)
 
    if (rec.encrypted) {
      // AES-GCM 복호화 후 스트리밍
      const encBuf = fs.readFileSync(fullPath)
      const nonce  = encBuf.slice(0, 12)
      const tag    = encBuf.slice(12, 28)
      const cipher = encBuf.slice(28)
 
      const decipher = crypto.createDecipheriv('aes-256-gcm', _aesKey, nonce)
      decipher.setAuthTag(tag)
      const wav = Buffer.concat([decipher.update(cipher), decipher.final()])
 
      res.setHeader('Content-Type', 'audio/wav')
      res.setHeader('Content-Length', wav.length)
      res.setHeader('Content-Disposition', `inline; filename="${rec.file_name || id}.wav"`)
      res.setHeader('Cache-Control', 'no-cache')
      return res.end(wav)
    } else {
      // 평문 파일 직접 스트리밍
      res.setHeader('Content-Type', 'audio/wav')
      res.setHeader('Content-Disposition', `inline; filename="${rec.file_name || id}.wav"`)
      res.setHeader('Cache-Control', 'no-cache')
      return fs.createReadStream(fullPath).pipe(res)
    }
  } catch (e) {
    log.error('[internal/recordings/stream]', e.message)
    if (!res.headersSent) res.status(500).json({ error: '스트리밍 오류' })
  }
})

// ══════════════════════════════════════════════════════════════
//  WebSocket
// ══════════════════════════════════════════════════════════════

// ── 시스템 메시지 삽입 + WS 브로드캐스트 헬퍼 ─────────────────
async function insertSystemMsg(roomId, actorId, actorName, eventType, extra = {}) {
  // ── 간결한 1줄 시스템 메시지 (클라이언트에서 날짜+시간 항상 표시) ──
  const contentMap = {
    invited:           (d) => `${d.inviterName}님이 ${d.targetName}님을 초대했습니다`,
    invited_bulk:      (d) => `${d.inviterName}님이 ${d.targetName}님을 초대했습니다`,
    accepted:          (d) => `${d.targetName}님이 참여했습니다`,
    rejected:          (d) => `${d.targetName}님이 초대를 거절했습니다`,
    kicked:            (d) => `${d.targetName}님이 내보내졌습니다`,
    left:              (d) => `${d.targetName}님이 나갔습니다`,
    created:           (d) => `${d.targetName}님이 그룹을 생성했습니다`,
    direct_accepted:   (d) => `${d.targetName}님이 1:1 대화를 수락했습니다`,
    direct_rejected:   (d) => `${d.targetName}님이 1:1 대화를 거절했습니다`,
    direct_request:    (d) => `${d.inviterName}님이 1:1 대화를 요청했습니다`,
    no_members:        ()  => `멤버가 없습니다. 초대해 주세요.`,
    video_joined:      (d) => `음성통화를 요청하였습니다`,
    video_left:        (d) => `${d.targetName}님이 영상채팅을 종료했습니다`,
    video_invited:     (d) => `${d.inviterName}님이 영상채팅을 초대했습니다`,
    // [신규] 1:1 → 그룹 전환
    converted_to_group:(d) => `${d.targetName}님이 참여해 그룹 채팅으로 전환됐습니다`,
    joined:            (d) => `${d.targetName}님이 참여했습니다`,
  }
  const fn = contentMap[eventType]
  if (!fn) return null
  const content = fn({ inviterName: actorName, targetName: extra.targetName || actorName, ...extra })
  const { rows } = await query(
    `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
     VALUES ($1, $2, $3, 'system', $4)
     RETURNING id,
               room_id          AS "roomId",
               sender_id        AS "senderId",
               sender_name      AS "senderName",
               msg_type         AS "type",
               content,
               created_at       AS "createdAt"`,
    [roomId, actorId, actorName, content]
  )
  if (rows.length) {
    await broadcast(roomId, { type: 'message', message: rows[0] })
  }
  return rows[0] || null
}

// 특정 사용자에게만 WS 메시지 전송 (userId 기반)
function broadcastTo(userId, data) {
  const msg = JSON.stringify(data)
  wss.clients.forEach(ws => {
    if (ws.readyState !== WebSocket.OPEN) return
    const sess = sessions.get(ws)
    if (sess && sess.userId === userId) ws.send(msg)
  })
}

// [v3 2026-05-07 5e] user_notifications INSERT + 실시간 'user_notification' WS broadcast
//   eventType: 'contact_request_incoming' | 'contact_request_accepted' | 'contact_request_rejected' | 'system' 등
//   variables: 치환 변수 원본 (예: { fromUserName, fromUserId })
async function insertUserNotification(userId, eventType, title, content, variables = {}, actionUrl = null, actionLabel = null) {
  try {
    const { rows } = await query(
      `INSERT INTO user_notifications (user_id, event_type, title, content, variables, action_url, action_label)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, user_id, event_type, title, content, variables, action_url, action_label, is_read, is_deleted, created_at`,
      [userId, eventType, title, content, JSON.stringify(variables), actionUrl, actionLabel]
    )
    const notif = rows[0]
    if (notif) {
      broadcastTo(userId, {
        type: 'user_notification',
        notification: notif,
      })
    }
    return notif
  } catch (e) {
    log.warn('[insertUserNotification]', e.message)
    return null
  }
}

// 같은 테넌트의 온라인 사용자 전원에게 브로드캐스트 (excludeUserId 제외 가능)
function broadcastToTenant(tenantId, data, excludeUserId = null) {
  const msg = JSON.stringify(data)
  wss.clients.forEach(ws => {
    if (ws.readyState !== WebSocket.OPEN) return
    const sess = sessions.get(ws)
    if (!sess) return
    if (sess.tenantId !== tenantId) return
    if (excludeUserId && sess.userId === excludeUserId) return
    ws.send(msg)
  })
}

// 신규/갱신 사용자(newMemberType)를 ERP 탭에서 볼 수 있는 타 테넌트 온라인 사용자에게 broadcast
// group_access_policies: sess.memberType(from) → newMemberType(to) allow 여부로 판단
// + 신규 사용자의 is_external_visible, tenantId의 is_external_visible 체크
async function broadcastToEligibleTenants(newUserTenantId, newMemberType, isExternalVisible, data, excludeUserId = null) {
  // 신규 사용자가 외부 노출 비허용이면 skip
  if (!isExternalVisible) return

  // 신규 사용자 테넌트의 is_external_visible 확인
  const { rows: tenantRows } = await query(
    `SELECT is_external_visible FROM tenants WHERE id=$1 LIMIT 1`, [newUserTenantId]
  ).catch(() => ({ rows: [] }))
  if (!tenantRows.length || !tenantRows[0].is_external_visible) return

  const msg = JSON.stringify(data)
  wss.clients.forEach(ws => {
    if (ws.readyState !== WebSocket.OPEN) return
    const sess = sessions.get(ws)
    if (!sess) return
    // 같은 테넌트는 broadcastToTenant에서 이미 처리
    if (sess.tenantId === newUserTenantId) return
    if (excludeUserId && sess.userId === excludeUserId) return
    // 파트너(9)는 ERP 탭 조회 불가
    if (Number(sess.memberType) === 9) return
    // 정책 체크: 이 사용자(sess.memberType)가 신규 사용자(newMemberType)를 볼 수 있는가
    const policy = getPolicy(Number(sess.memberType), Number(newMemberType))
    if (!policy.allow_direct && !policy.allow_group && !policy.allow_note) return
    ws.send(msg)
  })
}

async function broadcast(roomId, data, excludeWs = null, excludeUserId = null) {
  const { rows } = await query('SELECT user_id FROM room_members WHERE room_id=$1', [roomId]);
  const memberIds = new Set(rows.map(r => r.user_id));

  // [PERF] JSON 직렬화 1회 — 수신자 수와 무관하게 1번만
  const _serialized = JSON.stringify(data);
  // 온라인 사용자 → WS 전송
  const onlineUserIds = new Set();
  wss.clients.forEach(client => {
    if (client.readyState !== WebSocket.OPEN || client === excludeWs) return;
    const sess = sessions.get(client);
    if (!sess || !memberIds.has(sess.userId)) return;
    if (excludeUserId && sess.userId === excludeUserId) return;
    client.send(_serialized);
    onlineUserIds.add(sess.userId);
  });

  // 오프라인 사용자 → Web Push 전송 (메시지 타입만)
  if (data.type === 'message' && data.message) {
    const msg = data.message;
    // [FIX 2026-06-13] call_record(통화기록)·system 메시지는 일반 메시지 푸시 제외.
    //   통화는 call_invite 핸들러의 sendCallPush(CallKit/VoIP)가 담당한다.
    //   (기존: call_record 를 broadcast 하면 본문에 JSON 이 그대로 푸시되어 통화 알림이
    //    2개 뜨고, 메시지 알림 탭 시 통화화면이 아닌 /chat 으로 이동 + 앱 중복 실행)
    const _mtype = (msg.msg_type || msg.type || '').toString();
    if (_mtype === 'call_record' || _mtype === 'system') return;
    const senderId = msg.senderId || msg.sender_id;
    for (const uid of memberIds) {
      if (uid === senderId) continue;             // 발신자 제외
      // [DIAG 2026-06-25] 수신자별 푸시 판정 가시화 — online/background/offline + 푸시 여부.
      const _on = onlineUserIds.has(uid), _bg = backgroundUsers.has(uid)
      log.info(`[push/decide] room=${roomId} uid=${uid} online=${_on} background=${_bg} → ${(_on && !_bg) ? 'skip(포그라운드)' : 'PUSH 시도'}`)
      // [FIX 2026-06-25] 포그라운드(온라인 AND 비백그라운드)만 skip — 백그라운드 유저는 WS 를
      //   유지(통화 수신용)해 onlineUserIds 에 잡히지만, 화면이 꺼져 인앱 처리가 안 되므로
      //   반드시 FCM 푸시로 OS 알림을 보내야 한다. (기존: online 이면 무조건 skip → 백그라운드 미수신 버그)
      if (onlineUserIds.has(uid) && !backgroundUsers.has(uid)) continue;
      if (excludeUserId && uid === excludeUserId) continue;
      // [CHANGE 2026-06-27] 파일/이미지 메시지는 파일명 대신 친화 문구로 푸시 본문 표시.
      let rawContent
      if (_mtype === 'file' || msg.fileUrl || msg.file_url) {
        const _fn = (msg.fileUrl || msg.file_url || msg.fileName || msg.file_name || msg.content || '').toString().toLowerCase()
        const _isImg = /\.(jpg|jpeg|png|gif|webp|heic|heif|bmp)(\?|$)/.test(_fn)
        rawContent = _isImg ? '사진을 보냈습니다' : '파일이 전송되었습니다'
      } else {
        rawContent = (msg.content || '')
      }
      const preview = rawContent.replace(/<[^>]*>/g, '').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').trim()
      const body = preview.length > 60 ? preview.slice(0, 60) + '...' : preview
      sendPush(uid, {
        title:  msg.senderName || '새 메시지',
        body:   body || '새 메시지가 도착했습니다.',
        tag:    `msg-${roomId}`,
        url:    '/chat',
        type:   'message',
        roomId: roomId,
      }).catch(() => {})
    }
  }
}

// [NEW 2026-06-13] 활성 통화 재전송 — 백그라운드/오프라인이라 놓친 call_invite 를
//   WS 재접속(auth_ok) 시점에 다시 보내, 앱이 활성화되면 "활성 상태와 동일한" 인앱 인커밍
//   흐름(IncomingCallOverlay → 수락 → call_accept)을 그대로 타게 한다.
//   1:1 통화는 callee_id 가 비어있을 수 있어(=roomId 브로드캐스트) 방 멤버십으로 대상 판별.
async function redeliverActiveCallInvite(ws, userId) {
  try {
    const { rows } = await query(
      `SELECT cc.room_id, cc.call_type, cc.caller_id,
              u.username AS caller_username, u.alias_seq AS caller_alias
         FROM call_channels cc
         JOIN room_members rm ON rm.room_id = cc.room_id AND rm.user_id = $1
         JOIN rooms r ON r.id = cc.room_id AND r.type = 'direct'
         JOIN users u ON u.id = cc.caller_id
        WHERE cc.status = 'calling'
          AND cc.caller_id <> $1
          AND cc.started_at > NOW() - INTERVAL '40 seconds'
        ORDER BY cc.started_at DESC
        LIMIT 1`,
      [String(userId)]
    )
    if (!rows.length) return
    const c = rows[0]
    const callerName = userDisplayName(c.caller_username, c.caller_alias || 0)
    ws.send(JSON.stringify({
      type:     'video_signal',
      roomId:   c.room_id,
      event:    'call_invite',
      callType: c.call_type || 'voice',
      from:     c.caller_id,
      fromName: callerName,
    }))
    log.info(`[📞 call_invite 재전송(reconnect)] callee=${userId} room=${c.room_id} caller=${c.caller_id}`)
  } catch (e) { log.warn('[redeliverActiveCallInvite]', e?.message) }
}

function broadcastOnline() {
  // [PERF] onlineByUser 키 목록으로 직접 구성 — sessions.values() 순회 불필요
  const online = [...onlineByUser.keys()];
  // [NEW 2026-04-24] userStatuses 맵도 함께 전송
  // [NEW] background 유저도 statuses에 포함 — 클라이언트가 통화 가능 여부 판단에 활용
  const statusesMerged = Object.fromEntries(userStatuses.entries())
  for (const uid of backgroundUsers) {
    if (!statusesMerged[uid]) statusesMerged[uid] = 'background'
  }
  const statuses = statusesMerged
  const _msg = JSON.stringify({ type:'online_users', users:online, statuses });
  wss.clients.forEach(c => {
    if (c.readyState === WebSocket.OPEN) c.send(_msg);
  });
}

wss.on('connection', (ws, req, cookieToken) => {
  log.debug('[WS] 새 연결 클라이언트 수:', wss.clients.size)

  // [FIX] 쿠키 토큰으로 자동 인증 (auth 메시지 없이도 연결 유지)
  const autoAuthFromCookie = async () => {
    if (!cookieToken) return
    try {
      const d = jwt.verify(cookieToken, JWT_SECRET)
      const dispName = userDisplayName(d.username, d.aliasSeq || 0)
      sessions.set(ws, {
        userId:d.id, username:d.username, displayName:dispName,
        tenantId:d.tenantId, tenantName:d.tenantName,
        isAdmin:d.isAdmin||false, aliasSeq:d.aliasSeq||0,
        memberType: d.memberType || 1,
      })
      _addOnline(ws, d.id)
      ws.send(JSON.stringify({ type:'auth_ok', userId:d.id }))
      log.info('[WS] cookie auth_ok userId:', d.id)
      broadcastOnline()
      // [NEW 2026-06-13] 백그라운드에서 놓친 통화 재전송 → 활성 인커밍 흐름 재개
      redeliverActiveCallInvite(ws, d.id).catch(() => {})

      // ── [Fix] 쿠키 자동 인증 시에도 미수신 알림 발송 ──
      try {
        const userId = d.id
        // DB에서 직접 last_login_at 조회 (토큰 갱신 없이 로그인한 경우 대비)
        const { rows: loginRows } = await query(
          `SELECT last_login_at FROM users WHERE id=$1`, [userId]
        ).catch(() => ({ rows: [] }))
        const prevLoginAt = d.prevLoginAt || loginRows[0]?.last_login_at || null
        const sinceTime = prevLoginAt
          ? new Date(prevLoginAt).toISOString()
          : new Date(Date.now() - 7*24*60*60*1000).toISOString()

        const { rows: missedMsgs } = await query(
          `SELECT m.room_id AS "roomId", r.name AS "roomName", r.type AS "roomType",
                  COUNT(*) AS cnt,
                  MAX(m.content) AS "lastContent",
                  MAX(m.sender_name) AS "senderName"
           FROM messages m
           JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$1
           JOIN rooms r ON r.id=m.room_id
           LEFT JOIN message_reads mr ON mr.room_id=m.room_id AND mr.user_id=$1
           WHERE m.sender_id != $1
             AND m.msg_type NOT IN ('direct_accepted','system','video_invite','voice_invite')
             -- [FIX] message_reads 기반 + GREATEST(joined_at, sinceTime) fallback
             AND m.created_at > GREATEST(rm.joined_at, COALESCE(mr.last_read_at, $2::timestamptz))
           GROUP BY m.room_id, r.name, r.type
           ORDER BY MAX(m.created_at) DESC
           LIMIT 20`,
          [userId, sinceTime]
        )
        const { rows: missedNotes } = await query(
          `SELECT COUNT(*) AS cnt FROM notes
           WHERE receiver_id=$1 AND is_read=FALSE AND deleted_receiver=FALSE`,
          [userId]
        )
        const noteUnread = Number(missedNotes[0]?.cnt || 0)

        // 3) pending 1:1 채팅 요청 (로그아웃 중 받은 요청)
        //    경로A: chat_requests + 경로B: rooms.status 기반 (하위호환)
        const { rows: pendingReqs } = await query(
          `SELECT DISTINCT ON (requester_id)
             requester_id AS "requesterId",
             requester_name AS "requesterName",
             requester_tenant AS "requesterTenant",
             room_id AS "roomId"
           FROM (
             SELECT cr.requester_id,
                    u.username AS requester_name,
                    t.tenant_name AS requester_tenant,
                    (SELECT ro.id FROM rooms ro
                     WHERE ro.type='direct'
                       AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=ro.id AND rm.user_id=cr.requester_id)
                       AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=ro.id AND rm.user_id=$1)
                     LIMIT 1) AS room_id,
                    cr.created_at
               FROM chat_requests cr
               JOIN users u ON u.id = cr.requester_id
               JOIN tenants t ON t.id = u.tenant_id
              WHERE cr.target_id=$1 AND cr.status='pending'
             UNION
             SELECT rm2.user_id,
                    u2.username,
                    t2.tenant_name,
                    r.id,
                    r.created_at
               FROM rooms r
               JOIN room_members rm  ON rm.room_id  = r.id AND rm.user_id  = $1
               JOIN room_members rm2 ON rm2.room_id = r.id AND rm2.user_id != $1
               JOIN users u2   ON u2.id  = rm2.user_id
               JOIN tenants t2 ON t2.id  = u2.tenant_id
              WHERE r.type='direct'
                AND r.status IN ('pending','pending_sent')
                AND r.created_by = rm2.user_id
                AND NOT EXISTS (
                  SELECT 1 FROM chat_requests cr2
                   WHERE cr2.requester_id=rm2.user_id
                     AND cr2.target_id=$1
                     AND cr2.status='pending'
                )
           ) combined
           ORDER BY requester_id, created_at DESC`,
          [userId]
        )

        if (missedMsgs.length > 0 || noteUnread > 0 || pendingReqs.length > 0) {
          log.info(`[cookie auth] 미수신 — 대화:${missedMsgs.length}건, 쪽지:${noteUnread}건, 1:1요청:${pendingReqs.length}건`)
          ws.send(JSON.stringify({
            type: 'missed_notifications',
            messages: missedMsgs.map(r => ({
              roomId: r.roomId, roomName: r.roomName, roomType: r.roomType,
              count: Number(r.cnt), senderName: r.senderName, lastContent: r.lastContent,
              lastMessage: {
                content: r.lastContent, senderName: r.senderName,
                type: 'text', createdAt: new Date().toISOString(),
              },
            })),
            notes: [],
            noteUnread,
            pendingDirectRequests: pendingReqs,
          }))
        }
      } catch(e) {
        log.warn('[cookie auth] 미수신 알림 조회 실패:', e.message)
      }
    } catch(e) {
      log.debug('[WS] 쿠키 토큰 검증 실패 — auth 메시지 대기:', e.message)
    }
  }
  autoAuthFromCookie()

  ws.on('message', async raw => {
    let data; try { data = JSON.parse(raw); } catch { return; }
    switch (data.type) {
      // [NEW 2026-06-25] 기기 식별자 등록 — 쿠키 인증 등 auth 메시지를 안 보내는 경로 대응.
      //   클라이언트가 연결 직후 { type:'device', deviceId } 를 보내면 ws 에 태깅된다.
      case 'device': {
        if (typeof data.deviceId === 'string' && data.deviceId) {
          ws._deviceId = data.deviceId
          const s = sessions.get(ws); if (s) s.deviceId = data.deviceId
        }
        break
      }

      case 'auth': {
        try {
          const d = jwt.verify(data.token, JWT_SECRET);
          const dispName = userDisplayName(d.username, d.aliasSeq || 0);
          sessions.set(ws, {
            userId:d.id, username:d.username, displayName:dispName,
            tenantId:d.tenantId, tenantName:d.tenantName,
            isAdmin:d.isAdmin||false, aliasSeq:d.aliasSeq||0,
            memberType: d.memberType || 1,
          });
          // [v3 2026-04-28] 정책 broadcast 용 — ws 객체에 memberType 직접 저장
          //   wss.clients.forEach 시 sessions 조회 없이 빠르게 권한 매트릭스 발송 가능
          ws._userId         = d.id
          // [NEW 2026-06-25] 기기 식별자 — 계정당 1세션 뺏기에서 '같은 기기' 판별/통지 제외용
          ws._deviceId       = (typeof data.deviceId === 'string' && data.deviceId) ? data.deviceId : (ws._deviceId || null)
          ws._userMemberType = Number(d.memberType) || 1
          // [BUG FIX 2026-04-28] _addOnline 누락 — 쿠키 auth 에는 있는데 message auth 에 없어서
          //   토큰 기반 로그인 사용자가 다른 사람 눈에 항상 오프라인으로 표시되던 버그
          _addOnline(ws, d.id)
          ws.send(JSON.stringify({ type:'auth_ok', userId:d.id }));
          log.info('[WS] auth_ok userId:', d.id);
          broadcastOnline();
          // [NEW 2026-06-13] 백그라운드에서 놓친 1:1 통화 재전송 → 활성 인커밍 흐름 재개
          redeliverActiveCallInvite(ws, d.id).catch(() => {})

          // ── [FIX] 로그인 후 미수신 알림: 대화 메시지 + 쪽지 ──
          try {
            const userId = d.id

            // [FIX 배지] prev_login_at(이전 로그인 시각)으로 조회 기준 설정
            // prev_login_at: 이번 로그인 전 마지막 로그인 시각 → 로그아웃 중 받은 메시지 정확히 포함
            const { rows: loginTimeRows } = await query(
              `SELECT prev_login_at, last_login_at FROM users WHERE id=$1`, [userId]
            ).catch(() => ({ rows: [] }))
            const prevLoginAt = loginTimeRows[0]?.prev_login_at  // prev_login_at 우선
              || d.prevLoginAt                                     // 토큰 폴백
              || loginTimeRows[0]?.last_login_at                  // last_login_at 폴백
              || null
            const sinceTime = prevLoginAt
              ? new Date(prevLoginAt).toISOString()
              : new Date(Date.now() - 30*24*60*60*1000).toISOString()  // fallback: 30일

            // 1) 미수신 대화 메시지 — message_reads 기반 (DB 읽음 커서)
            const { rows: missedMsgs } = await query(
              `SELECT m.room_id AS "roomId", r.name AS "roomName", r.type AS "roomType",
                      COUNT(*) AS cnt,
                      MAX(m.content) AS "lastContent",
                      MAX(m.sender_name) AS "senderName"
               FROM messages m
               JOIN room_members rm ON rm.room_id=m.room_id AND rm.user_id=$1
               JOIN rooms r ON r.id=m.room_id
               LEFT JOIN message_reads mr ON mr.room_id=m.room_id AND mr.user_id=$1
               WHERE m.sender_id != $1
                 AND m.msg_type NOT IN ('direct_accepted','system','video_invite','voice_invite')
                 -- [FIX] fallback: sinceTime 단독 → GREATEST(rm.joined_at, sinceTime)
                 -- 기존: message_reads 없으면 sinceTime(30일) 기준 → 구 메시지도 unread 표시
                 -- 수정: 가입 시점과 마지막 로그인 중 더 늦은 시각 이후만 카운트
                 AND m.created_at > GREATEST(rm.joined_at, COALESCE(mr.last_read_at, $2::timestamptz))
               GROUP BY m.room_id, r.name, r.type
               ORDER BY MAX(m.created_at) DESC
               LIMIT 50`,
              [userId, sinceTime]
            )

            // 2) 미수신 쪽지
            const { rows: missedNotes } = await query(
              `SELECT n.id AS "noteId", n.subject,
                      s.username AS "senderName",
                      n.created_at AS "createdAt"
               FROM notes n
               JOIN users s ON s.id = n.sender_id
               WHERE n.receiver_id=$1
                 AND n.is_read=FALSE
                 AND n.deleted_receiver=FALSE
                 AND n.created_at > $2::timestamptz
               ORDER BY n.created_at DESC
               LIMIT 20`,
              [userId, sinceTime]
            )

            // 3) pending 1:1 채팅 요청
            //    경로A: chat_requests 기반 (기존)
            //    경로B: rooms.status IN ('pending','pending_sent') 기반 (rooms 직접 생성 흐름)
            const { rows: pendingReqs } = await query(
              `SELECT DISTINCT ON (cr_req_id)
                 cr_req_id AS "reqId",
                 requester_id AS "requesterId",
                 requester_name AS "requesterName",
                 requester_tenant AS "requesterTenant",
                 room_id AS "roomId"
               FROM (
                 -- 경로A: chat_requests 기반
                 SELECT cr.id AS cr_req_id,
                        cr.requester_id,
                        u.username AS requester_name,
                        t.tenant_name AS requester_tenant,
                        (SELECT ro.id FROM rooms ro
                         WHERE ro.type='direct'
                           AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=ro.id AND rm.user_id=cr.requester_id)
                           AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=ro.id AND rm.user_id=$1)
                         LIMIT 1) AS room_id,
                        cr.created_at
                   FROM chat_requests cr
                   JOIN users u ON u.id = cr.requester_id
                   JOIN tenants t ON t.id = u.tenant_id
                  WHERE cr.target_id=$1 AND cr.status='pending'
                 UNION
                 -- 경로B: rooms.status 기반 (pending_sent 하위호환 포함)
                 SELECT gen_random_uuid() AS cr_req_id,
                        rm2.user_id AS requester_id,
                        u2.username AS requester_name,
                        t2.tenant_name AS requester_tenant,
                        r.id AS room_id,
                        r.created_at
                   FROM rooms r
                   JOIN room_members rm  ON rm.room_id  = r.id AND rm.user_id  = $1
                   JOIN room_members rm2 ON rm2.room_id = r.id AND rm2.user_id != $1
                   JOIN users u2   ON u2.id  = rm2.user_id
                   JOIN tenants t2 ON t2.id  = u2.tenant_id
                  WHERE r.type='direct'
                    AND r.status IN ('pending','pending_sent')
                    AND r.created_by = rm2.user_id
                    AND NOT EXISTS (
                      SELECT 1 FROM chat_requests cr2
                       WHERE cr2.requester_id=rm2.user_id
                         AND cr2.target_id=$1
                         AND cr2.status='pending'
                    )
               ) combined
               ORDER BY cr_req_id, created_at DESC`,
              [userId]
            ).catch(() => ({ rows: [] }))

            if (missedMsgs.length > 0 || missedNotes.length > 0 || pendingReqs.length > 0) {
              log.info(`[auth_ok] 미수신 — 대화:${missedMsgs.length}건, 쪽지:${missedNotes.length}건, 1:1요청:${pendingReqs.length}건`)
              ws.send(JSON.stringify({
                type: 'missed_notifications',
                messages: missedMsgs.map(r => ({
                  roomId:      r.roomId,
                  roomName:    r.roomName,
                  roomType:    r.roomType,
                  count:       Number(r.cnt),
                  senderName:  r.senderName,
                  lastContent: r.lastContent,
                  lastMessage: {
                    content:    r.lastContent,
                    senderName: r.senderName,
                    type:       'text',
                    createdAt:  new Date().toISOString(),
                  },
                })),
                notes: missedNotes.map(n => ({
                  noteId:     n.noteId,
                  subject:    n.subject,
                  senderName: n.senderName,
                  createdAt:  n.createdAt,
                })),
                noteUnread: missedNotes.length,
                pendingDirectRequests: pendingReqs,
              }))
            }
          } catch(e) {
            log.warn('[auth_ok] 미수신 알림 조회 실패:', e.message)
          }
        } catch { ws.send(JSON.stringify({ type:'auth_error', message:'인증 실패' })); }
        break;
      }
      case 'message': {
        const sess = sessions.get(ws); if (!sess) return;
        const { rows: member } = await query(
          'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [data.roomId, sess.userId]
        );
        if (!member.length) return;

        // [NEW] system_request: pre_request 배너 버튼 → B에게 요청 알림만 발송 (메시지 저장 안 함)
        if (data.msgType === 'system_request') {
          const { rows: rInfo } = await query(
            `SELECT r.type, rm2.user_id AS other_user_id
             FROM rooms r
             LEFT JOIN room_members rm2 ON rm2.room_id=r.id AND rm2.user_id!=$1
             WHERE r.id=$2 LIMIT 1`,
            [sess.userId, data.roomId]
          )
          if (!rInfo.length || rInfo[0].type !== 'direct') break
          const otherUserId = rInfo[0].other_user_id
          if (!otherUserId) break

          const { rows: wsSenderChk } = await query('SELECT id FROM users WHERE id=$1 LIMIT 1', [sess.userId])
          if (!wsSenderChk.length) break

          const sName = sess.displayName || sess.username
          const { rows: prevReq } = await query(
            'SELECT id, status FROM chat_requests WHERE requester_id=$1 AND target_id=$2 ORDER BY created_at DESC LIMIT 1',
            [sess.userId, otherUserId]
          )
          if (prevReq.length && prevReq[0].status === 'pending') break
          else if (prevReq.length) {
            await query(`UPDATE chat_requests SET status='pending', created_at=NOW(), responded_at=NULL WHERE id=$1`, [prevReq[0].id])
          } else {
            await query('INSERT INTO chat_requests (requester_id, target_id) VALUES ($1,$2)', [sess.userId, otherUserId])
          }
          // 요청 시스템 메시지 삽입
          const { rows: reqMsg } = await query(
            `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
             VALUES ($1,$2,$3,'system',$4)
             RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                       sender_name AS "senderName", msg_type AS "type",
                       content, created_at AS "createdAt"`,
            [data.roomId, sess.userId, sName, `${sName}님이 1:1 대화를 요청했습니다.`]
          )
          const { rows: fullRoom } = await query(
            `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
             FROM rooms r WHERE r.id=$1`, [data.roomId]
          )
          if (reqMsg.length) await broadcast(data.roomId, { type: 'message', message: reqMsg[0] })
          // requesterTenant 먼저 조회 (사용 전 선언)
          const { rows: requesterTenant } = await query(
            'SELECT t.tenant_name FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1',
            [sess.userId]
          )
          const tName = requesterTenant[0]?.tenant_name || ''
          // B에게 direct_request 이벤트 발송 (addPendingDirectRequest → 수락/거절 팝업)
          sendToUser(otherUserId, {
            type: 'direct_request',
            request: {
              requesterId:     sess.userId,
              requesterName:   sName,
              requesterTenant: tName,
              roomId:          data.roomId,
            }
          })
          // room_created 함께 발송 (사이드바 방 목록 추가)
          sendToUser(otherUserId, {
            type: 'room_created',
            room: { ...(fullRoom[0] || { id: data.roomId }), status: 'pending' },
            requesterName: sName,
            isNewRequest: true,
          })
          // B에게 Web Push 발송 (브라우저 비활성/오프라인 대비)
          const wsDelivered = sendToUser.delivered  // sendToUser가 true 반환 시 WS 도달
          sendPush(otherUserId, {
            title: `${sName}님의 1:1 채팅 요청`,
            body:  `${sName}${tName ? ` (${tName})` : ''}님이 1:1 대화를 요청했습니다.`,
            icon:  '/assettalk_icon.png',
            tag:   'direct_request',
            url:   '/chat',
          }).catch(() => {})
          break
        }

        // [Fix Bug2] 정책 재확인 — 정책 변경 후에도 기존 방에서 메시지 차단
        // direct 방인 경우 발신자↔수신자 간 정책 체크
        const { rows: roomInfo } = await query(
          `SELECT r.type, rm2.user_id AS other_user_id
           FROM rooms r
           LEFT JOIN room_members rm2 ON rm2.room_id=r.id AND rm2.user_id!=$1
           WHERE r.id=$2 LIMIT 1`,
          [sess.userId, data.roomId]
        );
        if (roomInfo.length && roomInfo[0].type === 'direct' && roomInfo[0].other_user_id) {
          // [NEW 2026-06-24] 개인 차단 검사 — 양방향(내가 차단 / 상대가 차단) 모두 발신 차단.
          //   user_blocks 에 관계가 있으면 메시지 저장/전송 안 함.
          const { rows: blkRows } = await query(
            `SELECT 1 FROM user_blocks
              WHERE (blocker_id=$1 AND blocked_id=$2)
                 OR (blocker_id=$2 AND blocked_id=$1)
              LIMIT 1`,
            [sess.userId, roomInfo[0].other_user_id]
          );
          if (blkRows.length) {
            ws.send(JSON.stringify({
              type: 'message_blocked',
              roomId: data.roomId,
              reason: '차단된 사용자에게는 메시지를 보낼 수 없습니다.',
            }));
            return;
          }
          const { rows: myType }  = await query(
            `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
            [sess.userId]
          );
          const { rows: tgtType } = await query(
            `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
            [roomInfo[0].other_user_id]
          );
          const policy = getPolicy(
            Number(myType[0]?.member_type ?? 1),
            Number(tgtType[0]?.member_type ?? 1)
          );
          if (!policy.allow_direct) {
            // 차단된 경우 발신자에게만 오류 알림 (메시지 저장 안 함)
            ws.send(JSON.stringify({
              type: 'message_blocked',
              roomId: data.roomId,
              reason: '접근 권한 변경으로 인해 메시지를 보낼 수 없습니다.',
            }));
            return;
          }
        }

        const senderName = sess.displayName || sess.username;
        const { rows: mRows } = await query(
          `INSERT INTO messages (room_id,sender_id,sender_name,sender_tenant_name,msg_type,content,file_name,file_size,file_url)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                     sender_name AS "senderName", sender_tenant_name AS "senderTenantName",
                     msg_type AS type, content, file_name AS "fileName",
                     file_size AS "fileSize", file_url AS "fileUrl", created_at AS "createdAt"`,
          [data.roomId, sess.userId, senderName, sess.tenantName,
           data.msgType||'text', data.content||null, data.fileName||null, data.fileSize||null, data.fileUrl||null]
        );

        // [Fix Bug1] 외부 테넌트 pending_sent 방: 첫 메시지 전송 시 상대방에게 요청 발송
        if (roomInfo.length && roomInfo[0].type === 'direct' && roomInfo[0].other_user_id) {
          const { rows: roomStatus } = await query(
            `SELECT created_by FROM rooms WHERE id=$1`, [data.roomId]
          );
          if (roomStatus.length && roomStatus[0].created_by === sess.userId) {
            // pending_sent 상태 — 첫 메시지 전송이므로 B에게 요청 알림 발송
            const { rows: targetInfo } = await query(
              `SELECT u.tenant_id FROM users u WHERE u.id=$1`, [roomInfo[0].other_user_id]
            );
            if (targetInfo.length && targetInfo[0].tenant_id !== sess.tenantId) {
              // 외부 테넌트 — 요청 시스템 메시지 삽입 + B에게 WS 발송
              // [Fix] chat_requests 레코드 생성 (취소 감지에 필요)
              // [Fix] FK 위반 방지 — sess.userId가 users 테이블에 존재하는지 확인
              const { rows: wsSenderCheck } = await query(
                `SELECT id FROM users WHERE id=$1 LIMIT 1`, [sess.userId]
              )
              if (!wsSenderCheck.length) break  // 유효하지 않은 사용자면 스킵

              const { rows: prevReq } = await query(
                `SELECT id, status FROM chat_requests WHERE requester_id=$1 AND target_id=$2 ORDER BY created_at DESC LIMIT 1`,
                [sess.userId, roomInfo[0].other_user_id]
              )
              if (prevReq.length && prevReq[0].status === 'pending') {
                // 이미 pending 중 — 재발송 방지
              } else if (prevReq.length) {
                await query(
                  `UPDATE chat_requests SET status='pending', created_at=NOW(), responded_at=NULL WHERE id=$1`,
                  [prevReq[0].id]
                )
              } else {
                await query(
                  `INSERT INTO chat_requests (requester_id, target_id) VALUES ($1,$2)`,
                  [sess.userId, roomInfo[0].other_user_id]
                )
              }
              const { rows: reqMsg } = await query(
                `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
                 VALUES ($1, $2, $3, 'system', $4)
                 RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                           sender_name AS "senderName", msg_type AS "type",
                           content, created_at AS "createdAt"`,
                [data.roomId, sess.userId, senderName, `${senderName}님이 1:1 대화를 요청했습니다.`]
              );
              // pending_sent → created_by 유지 (아직 수락 전)
              const { rows: fullRoom } = await query(
                `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
                 FROM rooms r WHERE r.id=$1`, [data.roomId]
              );
              // B에게 방 + 요청 알림
              sendToUser(roomInfo[0].other_user_id, {
                type: 'room_created',
                room: { ...(fullRoom[0] || { id: data.roomId }), status: 'pending' },
                requesterName: senderName,
                isNewRequest: true,
              });
              // 시스템 메시지 broadcast
              if (reqMsg.length) {
                await broadcast(data.roomId, { type: 'message', message: reqMsg[0] });
              }
            }
          }
        }

        // [FIX1] call_record: 발신자는 클라이언트에서 로컬 addMessage 완료 → echo 제외
        // [FIX] rec_saved: 녹취한 본인만 받아야 함 → 방 전체 broadcast 금지
        if (data.msgType === 'rec_saved') {
          // rec_saved는 서버 저장용 — 클라이언트가 로컬 addMessage로 직접 처리
          // 방 전체에 보내면 상대방 화면에도 다운로드 아이콘이 표시되는 버그 발생
          // → broadcast 없음 (본인은 클라이언트에서 이미 addMessage로 처리됨)
        } else if (data.msgType === 'call_record') {
          broadcast(data.roomId, { type:'message', message:mRows[0] }, ws)  // ws 제외
        } else {
          broadcast(data.roomId, { type:'message', message:mRows[0] })
        }
        break;
      }
      // [NEW] 앱 백그라운드/포그라운드 상태 동기화
      //   Flutter: paused → set_status:background, resumed → set_status:online
      //   background 유저는 onlineByUser 에 유지 (통화 수신 가능) + statuses에 'background' 표시
      case 'set_status': {
        const sess = sessions.get(ws); if (!sess) break;
        const uid = String(sess.userId)
        if (data.status === 'background') {
          backgroundUsers.add(uid)
        } else {
          backgroundUsers.delete(uid)  // online, in_call 등 → background 해제
        }
        log.info(`[set_status] user=${uid} status=${data.status} → backgroundUsers.size=${backgroundUsers.size}`)
        broadcastOnline()
        break;
      }

      case 'typing': {
        const sess = sessions.get(ws); if (!sess) return;
        if (!data.roomId) return;
        const { rows: typingMember } = await query(
          'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2',
          [data.roomId, sess.userId]
        );
        if (!typingMember.length) return;
        broadcast(data.roomId, { type:'typing', roomId:data.roomId, userId:sess.userId, username:cleanDisplayName(sess.displayName, sess.username), isTyping:data.isTyping }, ws);
        break;
      }

      // ── 화상채팅 WebRTC 시그널링 릴레이 ─────────────────────
      case 'video_signal': {
        const sess = sessions.get(ws); if (!sess) return;
        const { roomId, to, event } = data;
        if (!roomId || !event) return;

        // 방 멤버 확인
        const { rows: memCheck } = await query(
          'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2',
          [roomId, sess.userId]
        );
        if (!memCheck.length) return;

        // join/leave 시 세션 갱신 + 참가자 수 + call_type 브로드캐스트
        const callType = data.callType || 'video'  // 'audio'=음성통화, 'video'=영상통화

        // [항목8] video_heartbeat — 클라이언트가 30초마다 전송, started_at 갱신으로 stale 방지
        if (event === 'heartbeat') {
          await query(
            `UPDATE video_sessions SET started_at=NOW()
             WHERE user_id=$1 AND room_id=$2 AND status='active'`,
            [sess.userId, roomId]
          ).catch(() => {})
          break
        }

        if (event === 'join') {
          // 중복 입장 시스템 메시지 방지
          const { rows: prevSess } = await query(
            `SELECT status FROM video_sessions WHERE user_id=$1 AND room_id=$2`,
            [sess.userId, roomId]
          ).catch(() => ({ rows: [] }))
          const alreadyActive = prevSess[0]?.status === 'active'

          await query(
            `INSERT INTO video_sessions (user_id, room_id, status, call_type, started_at)
             VALUES ($1,$2,'active',$3,NOW())
             ON CONFLICT (user_id, room_id) DO UPDATE SET status='active', call_type=$3, started_at=NOW()`,
            [sess.userId, roomId, callType]
          ).catch(() => {})
          const { rows: active } = await query(
            `SELECT user_id, call_type FROM video_sessions WHERE room_id=$1 AND status='active'`, [roomId]
          ).catch(() => ({ rows: [] }))

          // callTypes 맵: { userId: 'video'|'audio' } → 아이콘 구분
          const callTypes = {}
          active.forEach(r => { callTypes[r.user_id] = r.call_type })
          await broadcast(roomId, {
            type: 'video_participants_update',
            roomId, count: active.length,
            userIds: active.map(r => r.user_id),
            callTypes,
          })

          // [FIX 2026-04-29 v6] video_joined 시스템 메시지 제거 — call_record 말풍선과 중복
          //   기존: 영상/음성통화 입장 시 system + call_record 두 메시지가 동시 INSERT
          //   문제: 채팅창에 같은 이벤트가 알약 + 버블 두 번 표시되어 노이즈
          //   변경: call_record(calling/connected/ended) 말풍선만 사용. system 메시지 INSERT 생략.
          //   참고: 클라이언트 ChatFloatingWindow.jsx displayMsgs 에서도 패턴 기반 필터로 방어함.
          if (false && !alreadyActive) {
            const actorName = cleanDisplayName(sess.displayName, sess.username)
            const sysMsg = await insertSystemMsg(roomId, sess.userId, actorName, 'video_joined', { targetName: actorName })
            if (sysMsg) broadcast(roomId, { type: 'message', message: sysMsg })
          }
        }
        if (event === 'leave') {
          // [NEW 2026-06-25] 명시적 퇴장 → 이 유저가 이 방 세션을 보유 중이면 레지스트리 정리
          try {
            const _cur = activeMediaSessions.get(String(sess.userId))
            if (_cur && _cur.roomId === roomId) activeMediaSessions.delete(String(sess.userId))
          } catch {}
          await query(
            `UPDATE video_sessions SET status='ended', ended_at=NOW() WHERE user_id=$1 AND room_id=$2`,
            [sess.userId, roomId]
          ).catch(() => {})
          const { rows: active } = await query(
            `SELECT user_id, call_type FROM video_sessions WHERE room_id=$1 AND status='active'`, [roomId]
          ).catch(() => ({ rows: [] }))
          const callTypes = {}
          active.forEach(r => { callTypes[r.user_id] = r.call_type })
          await broadcast(roomId, {
            type: 'video_participants_update',
            roomId, count: active.length,
            userIds: active.map(r => r.user_id),
            callTypes,
          })

          // [FIX 2026-04-29 v6] video_left 시스템 메시지 제거 — call_record(ended) 말풍선과 중복
          //   기존: 통화/강의 종료 시 system 알약 + call_record 말풍선 두 메시지 동시 INSERT
          //   변경: 종료 처리는 call_record(ended) 말풍선이 담당 (녹취 다운로드 버튼 포함). system 메시지 생략.
          if (false) {
            const actorName = cleanDisplayName(sess.displayName, sess.username)
            const sysMsg = await insertSystemMsg(roomId, sess.userId, actorName, 'video_left', { targetName: actorName })
            if (sysMsg) broadcast(roomId, { type: 'message', message: sysMsg })
          }
        }

        // [FIX 2026-03-20] 파일 공유 필드(fileUrl, fileName, fileSize, page 등)
        // 기존엔 sdp/candidate/muted만 전달 → 커스텀 필드 누락으로 파일 공유 미동작
        // 수신 측에서 data.fileUrl 등이 undefined로 들어오는 버그 수정
        const payload = {
          type:      'video_signal',
          roomId,
          event,
          from:      sess.userId,
          fromName:  cleanDisplayName(sess.displayName, sess.username),
          // ── 통화 관련 핵심 필드 (call_invite / call_reject 등에서 수신 측이 필요)
          callType:  data.callType  || undefined,
          to:        data.to        || undefined,
          // [FIX 2026-06-19] WS call_invite 에도 거절 토큰 동봉 — 배너(거절)가 백그라운드-alive
          //   에서 bg isolate 로 처리될 때 토큰이 없어 거절이 무시되던 문제 방지(1:1 한정).
          rejectToken: (event === 'call_invite' && data.to)
                         ? makeRejectToken(roomId, String(data.to)) : undefined,
          avatarUrl: data.avatarUrl || undefined,
          callerId:  data.callerId  || undefined,
          sdp:       data.sdp       || undefined,
          candidate: data.candidate || undefined,
          muted:     data.muted     !== undefined ? data.muted : undefined,
          // 파일 공유 관련 필드
          fileUrl:   data.fileUrl   || undefined,
          fileName:  data.fileName  || undefined,
          fileSize:  data.fileSize  || undefined,
          page:      data.page      || undefined,
          // 녹취 관련 필드 (rec_request / rec_consent / recording_*)
          approved:       data.approved      !== undefined ? data.approved      : undefined,
          requesterName:  data.requesterName || undefined,
          recorderName:   data.recorderName  || undefined,
          // 발표자 양도 관련 필드
          presenterId:    data.presenterId   || undefined,
          presenterName:  data.presenterName || undefined,
          // [NEW 2026-06-22] 방장 위임(host_changed) 관련 필드 — 누락 시 수신측이 새 방장을 못 알아 휴면
          newHostId:      data.newHostId     || undefined,
          newHostName:    data.newHostName   || undefined,
          // 전자칠판 관련 필드 [이슈3 수정]
          stroke:         data.stroke        || undefined,
          // 레이저 포인터 관련 필드 [이슈3,4 수정]
          pos:            data.pos           || undefined,
          // 강의모드 관련 필드
          lectureMode:    data.lectureMode   !== undefined ? data.lectureMode : undefined,
          callMode:       data.callMode      || undefined,
          // 발표자 신청 관련 필드
          claimerId:      data.claimerId     || undefined,
          claimerName:    data.claimerName   || undefined,
          // 전체지우기/실행취소
          clearAll:       data.clearAll      !== undefined ? data.clearAll : undefined,
        };

        // ── call_channels 자동 처리 ─────────────────────────────────────────
        // [FIX 2026-06-21] callT 를 try 밖으로 호이스트 — 아래 릴레이(_skipInviteRelay)가 참조하므로
        //   try 블록 스코프에 두면 ReferenceError(callT is not defined) → 매 video_signal 마다 크래시.
        const callT = data.callType || 'voice'
        try {
          const myId = sess.userId

          if (event === 'call_invite') {
            // 발신자 → call_channels INSERT + call_record(calling) 메시지 저장
            const isGroupRoom = !to  // to 없으면 그룹 브로드캐스트
            // [2026-06-12] 1:1 통화 — 상대가 WS 미연결(오프라인/딥백그라운드/종료).
            //   푸시 토큰이 있으면 통화 푸시(type:'call')로 CallKit 수신화면을 띄울 수 있으므로
            //   그대로 진행(아래 call_channel 생성 + 통화 푸시). 토큰이 전혀 없으면 즉시 peer_offline.
            // [CHANGE 2026-06-21] invite 모델: 음성/영상은 오픈 시 상대를 부르지 않음(혼자 입장 후 '초대하기').
            //   → peer_offline 조기반환은 lecture(개별 초대)에만 적용. 음성/영상은 항상 채널 생성하고 진행.
            if (callT === 'lecture' && !isGroupRoom && to && !onlineByUser.has(String(to))) {
              const { rows: tk } = await query(
                `SELECT 1 FROM push_tokens WHERE user_id=$1 LIMIT 1`, [String(to)]
              ).catch(() => ({ rows: [] }))
              if (!tk.length) {
                log.info(`[📞 call_invite → peer_offline] caller=${myId} callee=${to} (offline, 푸시토큰 없음)`)
                sendToUser(myId, { type: 'video_signal', roomId, event: 'peer_offline', from: to, callType: callT })
                return
              }
              log.info(`[📞 call_invite → push] caller=${myId} callee=${to} (offline → 통화 푸시 발송 진행)`)
            }
            const initParticipants = JSON.stringify([{ id: myId, joinedAt: new Date().toISOString() }])
            const { rows: chRows } = await query(
              `INSERT INTO call_channels (room_id, call_type, caller_id, callee_id, status, participants, started_at)
               VALUES ($1,$2,$3,$4,'calling',$5::jsonb,NOW())
               RETURNING id`,
              [roomId, callT, myId, to || null, initParticipants]
            )
            const channelId = chRows[0]?.id
            if (channelId) {
              payload.channelId = channelId
              // [CHANGE 2026-06-21] invite 모델 — 음성/영상은 오픈 시 call_record(calling) broadcast 안 함.
              //   1:1·그룹 구분 없이, 초대는 '초대하기'(group_call_invite) 말풍선에서만 발송.
              //   (lecture 만 기존대로 오픈 시 메시지 발송)
              if (callT === 'lecture') {
                // [이벤트별 메시지] call_invite → '통화요청' 메시지 INSERT
                const senderName = cleanDisplayName(sess.displayName, sess.username)
                const crContent = JSON.stringify({ callType: callT, status: 'calling', duration: 0, callerId: myId, channelId, isGroup: isGroupRoom })
                const { rows: msgRows } = await query(
                  `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content, channel_id)
                   VALUES ($1,$2,$3,'call_record',$4,$5)
                   RETURNING id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                             msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"`,
                  [roomId, myId, senderName, crContent, channelId]
                )
                // channel에 msg_id 업데이트 (마지막 메시지 추적용)
                await query(`UPDATE call_channels SET msg_id=$1 WHERE id=$2`, [msgRows[0]?.id, channelId])
                log.info(`[📞 call_record(calling) broadcast] roomId=${roomId} msgId=${msgRows[0]?.id} channelId=${channelId}`)
                if (msgRows[0]) broadcast(roomId, { type: 'message', message: { ...msgRows[0], channelId } })
              }
            }
            // [NEW 2026-06-12] 통화 초대 푸시 — 오프라인/백그라운드 멤버에게 FCM/Web Push 알림.
            //   [CHANGE 2026-06-21] invite 모델 — 음성/영상은 오픈 시 푸시 안 함. '초대하기' 시점에 발송.
            try {
              if (callT === 'lecture') {
              const { rows: pushMembers } = await query(
                `SELECT user_id FROM room_members WHERE room_id=$1 AND user_id<>$2`,
                [roomId, myId]
              )
              const callerName2 = cleanDisplayName(sess.displayName, sess.username)
              const callLabel = callT === 'lecture' ? '강의' : callT === 'video' ? '영상통화' : '음성통화'
              for (const pm of pushMembers) {
                const uid = String(pm.user_id)
                // [FIX 2026-06-15-2] 모든 통화는 항상 push 발송 — onlineByUser/backgroundUsers
                //   상태 무관하게.
                //   이유: Android Doze 가 Dart isolate 를 paused 시키면 WS 는 살아있어도
                //         메시지 처리 불가. 서버는 이 상태를 알 수 없으므로 backgroundUsers
                //         Set 만으로는 판별 불가능 → 통화 누락의 race 가 항상 존재.
                //   안전성: 모바일은 flutter_callkit_incoming 의 callIdForRoom(roomId) 기반
                //          deterministic UUID 로 dedup → WS 와 FCM 두 경로로 동시 도착해도
                //          CallKit UI 는 한 번만 표시됨. CallController._handleIncomingInvite
                //          가 isCallKitActiveForRoom 으로 추가 가드.
                //   기존 조건(주석으로 보존): if (onlineByUser.has(uid) && !backgroundUsers.has(uid)) continue
                // [FIX 2026-06-13] sendPush 는 notification 블록을 함께 보내 Android 백그라운드
                //   핸들러가 깨어나지 않음(=CallKit 미표시) + iOS VoIP 미발송. → 통화 전용
                //   sendCallPush 로 교체: Android data-only(type:'call') + iOS PushKit VoIP + Web.
                log.info(`[📞 call_invite push] target=${uid} `
                  + `online=${onlineByUser.has(uid)} background=${backgroundUsers.has(uid)} `
                  + `room=${roomId} callType=${callT}`)
                sendCallPush(uid, {
                  roomId,
                  callerId:   myId,
                  callerName: callerName2,
                  callType:   callT,
                  isGroup:    isGroupRoom,
                }).catch(() => {})
              }
              } // end if(callT==='lecture')
            } catch (e) { log.warn('[call_invite push]', e?.message) }
          }

          else if (event === 'call_reject') {
            // [이벤트별 메시지] 수신자 거절 → call_channels UPDATE + 새 거절 메시지 INSERT
            const callerIdForReject = data.callerId || to || data.to
            log.info(`[📞 call_reject 수신] roomId=${roomId} callerIdForReject=${callerIdForReject} rejectedBy=${myId}`)
            // [NEW 2026-06-27] 발신자에게 거절을 직접 통지 → 발신자 통화창 종료(heartbeat/세션 정리).
            //   1:1 발신자가 즉시 connected 된 경우에도 확실히 끊기도록 DB매칭과 무관하게 relay.
            if (callerIdForReject) {
              sendToUser(String(callerIdForReject), {
                type: 'video_signal', roomId, event: 'call_reject',
                callType: data.callType || callT, from: myId,
                callerId: callerIdForReject, to: callerIdForReject,
              })
            }
            const { rows: ch } = await query(
              `UPDATE call_channels SET status='rejected', ended_at=NOW(), ended_by=$1
               WHERE room_id=$2 AND caller_id=$3 AND status IN ('calling','ringing','connected')
               RETURNING id, call_type, msg_id`,
              [myId, roomId, callerIdForReject]
            )
            log.info(`[📞 call_reject DB결과] updated=${ch.length} rows`)
            // [FIX 2026-06-19] 거절 시 양측 통화상태('in_call') 해제 — 고착되면 다음 발신이 '통화중'으로 막힘.
            if (callerIdForReject) _setUserStatus(callerIdForReject, null)
            _setUserStatus(myId, null)
            if (ch[0]?.id) {
              const channelId = ch[0].id
              const existingMsgId = ch[0].msg_id
              const senderName = cleanDisplayName(sess.displayName, sess.username)
              const crContent = JSON.stringify({ callType: ch[0].call_type || callT, status: 'rejected', duration: 0, callerId: callerIdForReject, channelId })
              if (existingMsgId) {
                await query(`UPDATE messages SET content=$1 WHERE id=$2`, [crContent, existingMsgId])
                const { rows: updMsg } = await query(
                  `SELECT id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                          msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"
                   FROM messages WHERE id=$1`, [existingMsgId]
                )
                log.info(`[📞 call_reject 메시지 UPDATE] msgId=${existingMsgId} channelId=${channelId}`)
                if (updMsg[0]) broadcast(roomId, { type: 'call_channel_update', message: { ...updMsg[0], channelId }, channelId })
              } else {
                const { rows: newMsg } = await query(
                  `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content, channel_id)
                   VALUES ($1,$2,$3,'call_record',$4,$5)
                   RETURNING id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                             msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"`,
                  [roomId, myId, senderName, crContent, channelId]
                )
                await query(`UPDATE call_channels SET msg_id=$1 WHERE id=$2`, [newMsg[0]?.id, channelId])
                log.info(`[📞 call_reject 메시지 INSERT] msgId=${newMsg[0]?.id} channelId=${channelId}`)
                if (newMsg[0]) broadcast(roomId, { type: 'message', message: { ...newMsg[0], channelId } })
              }
            }
          }

          else if (event === 'invite_cancelled') {
            // [이벤트별 메시지] 발신자 취소 → call_channels UPDATE + calling 버블 교체
            const { rows: ch } = await query(
              `UPDATE call_channels SET status='cancelled', ended_at=NOW(), ended_by=$1
               WHERE room_id=$2 AND caller_id=$1 AND status IN ('calling','ringing','connected')
               RETURNING id, caller_id, call_type, msg_id`,
              [myId, roomId]
            )
            // [FIX 2026-06-19] 취소 시 양측 통화상태('in_call') 해제 — 연결 후 취소 케이스 포함.
            _setUserStatus(myId, null)
            { const _callee = to || data.to; if (_callee) _setUserStatus(_callee, null) }
            if (ch[0]?.id) {
              const channelId = ch[0].id
              const existingMsgId = ch[0].msg_id
              const senderName = cleanDisplayName(sess.displayName, sess.username)
              const crContent = JSON.stringify({ callType: ch[0].call_type || callT, status: 'cancelled', duration: 0, callerId: ch[0].caller_id, channelId })
              if (existingMsgId) {
                await query(`UPDATE messages SET content=$1 WHERE id=$2`, [crContent, existingMsgId])
                const { rows: updMsg } = await query(
                  `SELECT id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                          msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"
                   FROM messages WHERE id=$1`, [existingMsgId]
                )
                log.info(`[📞 invite_cancelled 메시지 UPDATE] msgId=${existingMsgId} channelId=${channelId}`)
                if (updMsg[0]) broadcast(roomId, { type: 'call_channel_update', message: { ...updMsg[0], channelId }, channelId })
              } else {
                const { rows: newMsg } = await query(
                  `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content, channel_id)
                   VALUES ($1,$2,$3,'call_record',$4,$5)
                   RETURNING id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                             msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"`,
                  [roomId, myId, senderName, crContent, channelId]
                )
                await query(`UPDATE call_channels SET msg_id=$1 WHERE id=$2`, [newMsg[0]?.id, channelId])
                log.info(`[📞 invite_cancelled 메시지 INSERT] msgId=${newMsg[0]?.id} channelId=${channelId}`)
                if (newMsg[0]) broadcast(roomId, { type: 'message', message: { ...newMsg[0], channelId } })
              }
            }
          }

          else if (event === 'no_answer') {
            // [이벤트별 메시지] 부재중 → call_channels UPDATE + 새 부재중 메시지 INSERT
            log.info(`[📞 no_answer 수신] roomId=${roomId} callerId=${data.callerId} from=${myId}`)
            const callerId = data.callerId || to
            // [FIX 2026-06-19] 무응답 종료 시 양측 통화상태('in_call') 해제.
            if (callerId) _setUserStatus(callerId, null)
            _setUserStatus(myId, null)
            const { rows: ch } = await query(
              `UPDATE call_channels SET status='missed', ended_at=NOW()
               WHERE room_id=$2 AND caller_id=$1 AND status IN ('calling','ringing')  /* [FIX 2026-06-27] connected 제외 — 수락된 통화를 stale no_answer 가 죽이지 않게 */
               RETURNING id, call_type, msg_id`,
              [callerId, roomId]
            )
            if (ch[0]?.id) {
              const channelId = ch[0].id
              const existingMsgId = ch[0].msg_id
              const { rows: callerInfo } = await query(
                `SELECT username FROM users WHERE id=$1`, [callerId]
              )
              const callerName = callerInfo[0]?.username || '알 수 없음'
              const crContent = JSON.stringify({ callType: ch[0].call_type || callT, status: 'missed', duration: 0, callerId, channelId })

              if (existingMsgId) {
                // [FIX] calling 버블 있으면 UPDATE → missed로 교체
                await query(`UPDATE messages SET content=$1 WHERE id=$2`, [crContent, existingMsgId])
                const { rows: updMsg } = await query(
                  `SELECT id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                          msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"
                   FROM messages WHERE id=$1`, [existingMsgId]
                )
                log.info(`[📞 no_answer 메시지 UPDATE] msgId=${existingMsgId} channelId=${channelId}`)
                if (updMsg[0]) broadcast(roomId, { type: 'call_channel_update', message: { ...updMsg[0], channelId }, channelId })
              } else {
                const { rows: newMsg } = await query(
                  `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content, channel_id)
                   VALUES ($1,$2,$3,'call_record',$4,$5)
                   RETURNING id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                             msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"`,
                  [roomId, callerId, callerName, crContent, channelId]
                )
                await query(`UPDATE call_channels SET msg_id=$1 WHERE id=$2`, [newMsg[0]?.id, channelId])
                log.info(`[📞 no_answer 메시지 INSERT] msgId=${newMsg[0]?.id} channelId=${channelId}`)
                if (newMsg[0]) broadcast(roomId, { type: 'message', message: { ...newMsg[0], channelId } })
              }
            }
          }

          else if (event === 'leave') {
            // [NEW 2026-04-24] leave → 상태 해제 (다시 online으로)
            _setUserStatus(myId, null)

            // 참가자 나갈 때: participants 업데이트 → 남은 참가자 없으면 ended
            const { rows: chActive } = await query(
              `SELECT id, msg_id, caller_id, participants, connected_at, status
               FROM call_channels
               WHERE room_id=$1 AND status IN ('connected','calling','ringing')
               ORDER BY started_at DESC LIMIT 1`,
              [roomId]
            )
            log.info(`[📞 leave 조회] roomId=${roomId} found=${chActive.length} myId=${myId}`)
            if (chActive.length) {
              const ch0 = chActive[0]
              // participants에서 나간 사람 leaveAt 기록
              let parts = []
              try { parts = JSON.parse(ch0.participants || '[]') } catch {}
              const wasInParts = parts.some(p => p.id === myId)
              if (wasInParts) {
                parts = parts.map(p => p.id === myId ? { ...p, leftAt: new Date().toISOString() } : p)
              } else {
                // participants에 없는 참가자(join 이벤트 미전송)도 leaveAt 기록으로 추가
                parts = [...parts, { id: myId, leftAt: new Date().toISOString() }]
              }
              const stillActive = parts.filter(p => !p.leftAt)

              // [FIX 2026-06-19] 1:1(direct) 방은 한쪽이 나가면 통화 종료.
              //   (한쪽만 leave 시 채널이 connected로 남아 → 몇 시간 뒤 다른 leave가 거대한 duration으로
              //    닫고, 상대 상태가 'in_call'로 고착돼 다음 발신이 '통화중'으로 막히던 문제)
              let isDirectRoom = false
              try {
                const { rows: rt } = await query(`SELECT type FROM rooms WHERE id=$1`, [roomId])
                isDirectRoom = rt[0]?.type === 'direct'
              } catch {}
              // [CHANGE 2026-06-26] 종료 정책:
              //   · 1:1(direct): 한쪽만 나가도 전체 종료 (isDirectRoom)
              //   · 그룹: 남은 인원이 1명 이하면 종료 (혼자 남은 통화는 끝냄 → 좀비/혼자 대기 방지)
              const shouldEnd = stillActive.length <= 1 || isDirectRoom

              log.info(`[📞 leave] roomId=${roomId} myId=${myId} stillActive=${stillActive.length} direct=${isDirectRoom} currentStatus=${ch0.status}`)
              // [NEW 2026-06-25] 떠나는 사용자의 '사용자녹취(개별 egress)' 보관 — stop 미클릭 종료 대비.
              //   본인 egress → 중지·암호화·call_recordings 등록·rec_record_ready push. (없으면 no-op)
              _stopAndArchivePartEgress(roomId, myId).catch(() => {})
              if (shouldEnd) {
                // [NEW 2026-06-25] 통화 종료 → 남아있는 사용자녹취 egress 전원 보관
                try {
                  const _pre = _lkRoomName(roomId) + '::'
                  for (const _k of Array.from(_recPartEgress.keys())) {
                    if (_k.startsWith(_pre)) _stopAndArchivePartEgress(roomId, _k.slice(_pre.length)).catch(() => {})
                  }
                } catch {}
                // [NEW 2026-06-21] 통화 종료 → 시스템 녹취 자동 중지 + 암호화 보관(참여자 목록 = parts).
                _stopAndArchiveEgress(roomId, ch0.id, parts).catch(() => {})
                // [FIX 2026-06-19] 통화 종료 → 참가자 전원 통화상태 해제 (한쪽만 leave한 1:1에서 상대 'in_call' 고착 방지)
                for (const p of parts) { if (p.id) _setUserStatus(p.id, null) }
                // 마지막 참가자 → 채널 종료
                // [FIX] no_answer/call_reject race: 이미 missed/rejected/cancelled이면 ended로 덮어쓰지 않음
                const { rows: ch } = await query(
                  `UPDATE call_channels
                   SET status='ended', ended_at=NOW(), ended_by=$1, participants=$2::jsonb,
                       duration_sec=GREATEST(0, EXTRACT(EPOCH FROM (NOW()-COALESCE(connected_at, started_at)))::INTEGER)
                   WHERE id=$3 AND status NOT IN ('missed','rejected','cancelled','ended')
                   RETURNING id, msg_id, duration_sec, caller_id`,
                  [myId, JSON.stringify(parts), ch0.id]
                )
                if (ch.length === 0) {
                  log.info(`[📞 leave→ended skip] 이미 처리된 상태(${ch0.status}) roomId=${roomId}`)
                }
                if (ch[0]?.id) {
                  const dur = ch[0].duration_sec || 0
                  const callerId = ch[0].caller_id
                  const channelId = ch[0].id
                  const existingMsgId = ch[0].msg_id
                  const { rows: callerInfo } = await query(
                    `SELECT username FROM users WHERE id=$1`, [callerId]
                  )
                  const callerName = callerInfo[0]?.username || '알 수 없음'
                  const crContent = JSON.stringify({ callType: callT, status: 'ended', duration: dur, callerId, channelId })

                  if (existingMsgId) {
                    // [FIX] calling 버블 있으면 UPDATE → ended로 교체 (중복 버블 방지)
                    await query(`UPDATE messages SET content=$1 WHERE id=$2`, [crContent, existingMsgId])
                    const { rows: updMsg } = await query(
                      `SELECT id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                              msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"
                       FROM messages WHERE id=$1`, [existingMsgId]
                    )
                    log.info(`[📞 ended 메시지 UPDATE] roomId=${roomId} duration=${dur}s msgId=${existingMsgId} channelId=${channelId}`)
                    if (updMsg[0]) broadcast(roomId, { type: 'call_channel_update', message: { ...updMsg[0], channelId }, channelId })
                  } else {
                    // msg_id 없으면 새 INSERT
                    const { rows: newMsg } = await query(
                      `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content, channel_id)
                       VALUES ($1,$2,$3,'call_record',$4,$5)
                       RETURNING id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                                 msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"`,
                      [roomId, callerId, callerName, crContent, channelId]
                    )
                    await query(`UPDATE call_channels SET msg_id=$1 WHERE id=$2`, [newMsg[0]?.id, channelId])
                    log.info(`[📞 ended 메시지 INSERT] roomId=${roomId} duration=${dur}s msgId=${newMsg[0]?.id} channelId=${channelId}`)
                    if (newMsg[0]) broadcast(roomId, { type: 'message', message: { ...newMsg[0], channelId } })
                  }
                }
              } else {
                // 아직 참가자 있음 → participants만 업데이트 (채널 유지)
                await query(
                  `UPDATE call_channels SET participants=$1::jsonb WHERE id=$2`,
                  [JSON.stringify(parts), ch0.id]
                )
              }
            }
          }

          else if (event === 'call_accepted' || event === 'call_accept' || event === 'join') {
            // [FIX 2026-06-27] browser 수신자는 WS 'call_accept'(ed 없음) 를 보냄 — 이걸 포함해야
            //   'calling'→'connected' 전환이 일어남. (browser 는 HTTP /api/call/accept 미호출,
            //    'join' 시그널도 joinLivekitRoom 으로 대체돼 미송신 → 이 핸들러가 유일한 전환점)
            // [NEW 2026-04-24] 수락/참가자 → 상태 'in_call' / 'in_lecture' 설정
            const callType = data.callType
            _setUserStatus(myId, callType === 'lecture' ? 'in_lecture' : 'in_call')

            // 수락/참가 → status=connected + participants 업데이트 + broadcast
            // [FIX] 발신자(caller_id)가 join을 보내도 connected로 바꾸지 않음
            // 발신자가 join하면 수신자 응답 전인데도 connected가 되어 no_answer가 실패함
            const { rows: callerCheck } = await query(
              `SELECT caller_id FROM call_channels WHERE room_id=$1 AND status IN ('calling','ringing','connected') ORDER BY started_at DESC LIMIT 1`,
              [roomId]
            )
            const isCallerJoin = callerCheck[0]?.caller_id === myId
            log.info(`[📞 join/call_accepted] roomId=${roomId} myId=${myId} isCallerJoin=${isCallerJoin}`)
            await query(
              `UPDATE call_channels
               SET status=CASE WHEN $4 THEN status ELSE 'connected' END,
                   connected_at=CASE WHEN $4 THEN connected_at ELSE COALESCE(connected_at, NOW()) END,
                   callee_id=COALESCE(callee_id, CASE WHEN $4 THEN NULL::uuid ELSE $1::uuid END),
                   participants=participants || $2::jsonb
               WHERE room_id=$3 AND status IN ('calling','ringing','connected')`,
              [myId, JSON.stringify([{ id: myId, joinedAt: new Date().toISOString() }]), roomId, isCallerJoin]
            )
            // [NEW 2026-06-21] 시스템 녹취 — 참여자 2명 이상이면 자동 시작(1명 단독은 녹음 안 함).
            //   사용자 조작 없음(백그라운드). 전원 퇴장 시 leave 핸들러에서 중지+암호화 보관.
            try {
              const { rows: pcRows } = await query(
                `SELECT participants FROM call_channels WHERE room_id=$1 AND status='connected' ORDER BY started_at DESC LIMIT 1`, [roomId]
              )
              let pc = []; try { pc = JSON.parse(pcRows[0]?.participants || '[]') } catch {}
              const activeCount = pc.filter(p => p && p.id && !p.leftAt).length
              if (activeCount >= 2) _startRoomEgress(roomId, myId).catch(() => {})
            } catch {}
            // [동기화] 발신자에게만 수락 알림 — 방 전체 broadcast 금지
            // broadcast하면 수신자도 받아서 _callPending이 지워지는 버그 발생
            const { rows: callerRows } = await query(
              `SELECT caller_id FROM call_channels
               WHERE room_id=$1 AND status='connected' ORDER BY started_at DESC LIMIT 1`,
              [roomId]
            )
            const callerId = callerRows[0]?.caller_id
            log.info(`[📞 call_accepted_sync] roomId=${roomId} acceptedBy=${myId} callerId=${callerId}`)
            if (callerId && callerId !== myId) {
              // 발신자에게만 전달
              wss.clients.forEach(c => {
                if (c.readyState !== WebSocket.OPEN) return
                const s = sessions.get(c)
                if (s && s.userId === callerId) {
                  c.send(JSON.stringify({
                    type: 'call_accepted_sync',
                    roomId,
                    acceptedBy: myId,
                    acceptedByName: cleanDisplayName(sess.displayName, sess.username),
                  }))
                }
              })
            }
          }

          else if (event === 'lecture_started') {
            // [NEW 2026-04-24] 강의 시작자 → 'in_lecture'
            _setUserStatus(myId, 'in_lecture')

            // 강의모드 시작 → call_channels에 lecture 채널 생성
            const initParticipants = JSON.stringify([{ id: myId, joinedAt: new Date().toISOString() }])
            const { rows: lecChRows } = await query(
              `INSERT INTO call_channels (room_id, call_type, caller_id, status, participants, started_at, connected_at)
               VALUES ($1,'lecture',$2,'connected',$3::jsonb,NOW(),NOW())
               RETURNING id`,
              [roomId, myId, initParticipants]
            )
            const lecChannelId = lecChRows[0]?.id
            if (lecChannelId) {
              const senderName = cleanDisplayName(sess.displayName, sess.username)
              const crContent = JSON.stringify({ callType: 'lecture', status: 'calling', duration: 0, callerId: myId, channelId: lecChannelId })
              const { rows: lecMsgRows } = await query(
                `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content, channel_id)
                 VALUES ($1,$2,$3,'call_record',$4,$5)
                 RETURNING id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                           msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"`,
                [roomId, myId, senderName, crContent, lecChannelId]
              )
              await query(`UPDATE call_channels SET msg_id=$1 WHERE id=$2`, [lecMsgRows[0]?.id, lecChannelId])
              if (lecMsgRows[0]) broadcast(roomId, { type: 'message', message: { ...lecMsgRows[0], channelId: lecChannelId } })
              payload.channelId = lecChannelId
            }
          }

          else if (event === 'group_call_invite') {
            // [2026-06-12] 그룹통화 초대 — 채팅 말풍선(call_record)로 발송. 개별 알림배너 없음.
            //   현재 방의 활성 그룹 통화 채널을 찾아 call_record 메시지를 broadcast → 멤버는
            //   말풍선의 "입장" 링크로 같은 통화에 합류.
            // [FIX 2026-06-22] 초대 의도(callT)에 맞는 채널만 선택.
            //   기존: call_type 무관하게 "가장 최근 활성 채널"을 집어, 강의 채널이 남아 있으면
            //         통화 '초대하기'가 그 강의 채널을 물어 call_record 가 callType:'lecture' 로 나가고
            //         수신측이 강의창으로 진입하는 버그. → (call_type='lecture') = 의도 로 필터.
            const _wantLecture = (callT === 'lecture')
            const { rows: gChRows } = await query(
              `SELECT id, call_type, callee_id, status FROM call_channels
                WHERE room_id=$1
                  AND status IN ('calling','ringing','connected')
                  AND (call_type = 'lecture') = $2
                ORDER BY started_at DESC LIMIT 1`,
              [roomId, _wantLecture]
            )
            let gCh = gChRows[0]
            // [2026-06-21] status 불일치 대비 폴백 — 종료/거절/취소/부재중이 아닌 최근 채널 (의도 필터 동일 적용)
            if (!gCh) {
              const { rows: fbRows } = await query(
                `SELECT id, call_type, callee_id, status FROM call_channels
                  WHERE room_id=$1 AND status NOT IN ('ended','rejected','cancelled','missed')
                    AND (call_type = 'lecture') = $2
                  ORDER BY started_at DESC LIMIT 1`,
                [roomId, _wantLecture]
              )
              gCh = fbRows[0]
            }
            // [2026-06-21] 활성 call_channel 자체가 없으면 (video_session 기반 통화) — 활성 세션으로 새 채널 생성
            if (!gCh) {
              const { rows: vsRows } = await query(
                `SELECT call_type FROM video_sessions WHERE room_id=$1 AND status='active' ORDER BY started_at DESC LIMIT 1`,
                [roomId]
              )
              if (vsRows[0]) {
                const _ct = (callT && callT !== 'voice') ? callT : (vsRows[0].call_type || 'voice')
                // [FIX 2026-06-27] 발신자 혼자(수락 전)인데 'connected'로 생성하던 버그 → 'calling' 로 생성.
                //   이 핸들러가 broadcast 하는 call_record 도 status:'calling' 이라 일치시킴.
                //   수신자가 입장(join/call_accepted)하면 join 핸들러가 'connected'로 전환.
                const _initParts = JSON.stringify([{ id: myId, joinedAt: new Date().toISOString() }])
                const { rows: insRows } = await query(
                  `INSERT INTO call_channels (room_id, call_type, caller_id, status, participants, started_at)
                   VALUES ($1,$2,$3,'calling',$4::jsonb,NOW())
                   RETURNING id, call_type, callee_id, status`,
                  [roomId, _ct, myId, _initParts]
                )
                gCh = insRows[0]
                log.info(`[group_call_invite] 활성채널 없음 → video_session(${_ct}) 기반 새 채널 생성(calling) ${gCh?.id}`)
              }
            }
            log.info(`[group_call_invite] roomId=${roomId} caller=${myId} 채널=${gCh ? gCh.id + '(' + gCh.status + ')' : '없음'}`)
            if (gCh) {
              const _isGroupCall = !gCh.callee_id   // callee_id 없으면 그룹
              const senderName = cleanDisplayName(sess.displayName, sess.username)
              const crContent = JSON.stringify({
                callType: gCh.call_type === 'lecture' ? 'lecture' : gCh.call_type === 'video' ? 'video' : 'voice',
                status: 'calling', duration: 0,
                callerId: myId, channelId: gCh.id, isGroup: _isGroupCall,
              })
              // [NEW 2026-06-27][C] 말풍선 중복 방지 — 같은 channelId의 call_record 가
              //   최근 60초 내 이미 있으면 새 INSERT/broadcast 생략(채팅방 초대 말풍선 1개 유지).
              //   푸시(아래)는 그대로 진행 → 미입장 멤버 재호출은 가능.
              const { rows: dupRows } = await query(
                `SELECT id FROM messages
                  WHERE room_id=$1 AND channel_id=$2 AND msg_type='call_record'
                    AND created_at > NOW() - INTERVAL '60 seconds'
                  ORDER BY created_at DESC LIMIT 1`,
                [roomId, gCh.id]
              )
              if (dupRows[0]) {
                log.info(`[group_call_invite] 최근 초대 말풍선 존재(msgId=${dupRows[0].id}) → 중복 INSERT 생략, 푸시만 진행`)
              } else {
                const { rows: gMsgRows } = await query(
                  `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content, channel_id)
                   VALUES ($1,$2,$3,'call_record',$4,$5)
                   RETURNING id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                             msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"`,
                  [roomId, myId, senderName, crContent, gCh.id]
                )
                if (gMsgRows[0]) broadcast(roomId, { type: 'message', message: { ...gMsgRows[0], channelId: gCh.id } })
                log.info(`[group_call_invite] 말풍선 INSERT msgId=${gMsgRows[0]?.id} channelId=${gCh.id}`)
              }

              // [NEW 2026-06-21] 초대 시점에 멤버 푸시 — 오픈 시 푸시를 분리했으므로 여기서 발송.
              //   미참여(오프라인/백그라운드) 멤버에게 통화 푸시 → 입장 유도.
              try {
                const callT2 = gCh.call_type === 'lecture' ? 'lecture' : gCh.call_type === 'video' ? 'video' : 'voice'
                const callerName3 = cleanDisplayName(sess.displayName, sess.username)
                // [NEW 2026-06-27] 알림 표시명 = 대화방명(없으면 발신자명)
                let roomName2 = ''
                try { const _rn = await query(`SELECT name FROM rooms WHERE id=$1`, [roomId]); roomName2 = (_rn.rows[0]?.name || '').trim() } catch {}
                const notifyName2 = roomName2 || callerName3 || '대화방'
                const { rows: gPushMembers } = await query(
                  `SELECT rm.user_id FROM room_members rm
                    WHERE rm.room_id=$1 AND rm.user_id<>$2
                      AND NOT EXISTS (
                        SELECT 1 FROM video_sessions vs
                         WHERE vs.room_id=rm.room_id AND vs.user_id=rm.user_id
                           AND vs.status='active' AND vs.started_at > NOW() - INTERVAL '2 minutes'
                      )`,
                  [roomId, myId]
                )
                for (const pm of gPushMembers) {
                  const _uid = String(pm.user_id)
                  // [NEW 2026-06-21] 인앱 알림(비-링잉) — 온라인이지만 다른 방을 보고 있는 사용자에게
                  //   토스트용 신호. (수신 팝업/링잉 아님 — 클라가 작은 알림으로 표시)
                  sendToUser(_uid, {
                    type: 'call_invite_notice',
                    roomId, channelId: gCh.id,
                    callerId: myId, callerName: callerName3,
                    roomName: notifyName2,  // [NEW 2026-06-27] 인앱 알림 표시명(대화방명)
                    callType: callT2, isGroup: _isGroupCall,
                  })
                  sendCallPush(_uid, {
                    roomId, callerId: myId, callerName: callerName3, callType: callT2, isGroup: _isGroupCall,
                  }).catch(() => {})
                }
              } catch (e) { log.warn('[group_call_invite push]', e?.message) }
            }
          }

        } catch(e) {
          log.warn('[call_channels] 처리 오류:', e.message)
        }
        // ────────────────────────────────────────────────────────────────────

        // [FIX] call_reject/no_answer: 발신자(callerId)에게만 전달
        // to 없이 방 전체 브로드캐스트하면 수신자 본인도 받아 _callPending이 지워짐
        // [FIX 2026-06-18] invite_cancelled 는 caller-target 에서 제외 — 발신측이 끊는 신호이므로
        //   반드시 '수신자'에게 가야 인커밍 알림이 닫힌다. to 가 있으면 그 대상, 없으면 방
        //   브로드캐스트(발신자=ws 제외)로 수신자에게 도달. (기존엔 callerId 가 실리면 발신자에게만
        //   가서 수신측 알림이 안 닫히는 잠재 버그였음)
        const _callerTargetEvents = ['call_reject','no_answer']
        const _callerTarget = !to && _callerTargetEvents.includes(event)
          ? (data.callerId || null)
          : null

        // [CHANGE 2026-06-21] invite 모델 — 음성/영상 call_invite 는 상대에게 신호 중계 안 함.
        //   (수신 팝업/링잉/사이드바 알림 제거). 초대는 '초대하기'(group_call_invite) 말풍선으로만.
        const _skipInviteRelay = (event === 'call_invite' && callT !== 'lecture')

        if (_skipInviteRelay) {
          // 중계 생략 (오픈은 조용히 — 채널만 생성됨)
        } else if (to || _callerTarget) {
          // 특정 유저에게만 전달 (offer/answer/ice + call_reject/no_answer/invite_cancelled)
          const targetId = to || _callerTarget
          wss.clients.forEach(c => {
            if (c.readyState !== WebSocket.OPEN) return;
            const s = sessions.get(c);
            if (s && s.userId === targetId) c.send(JSON.stringify(payload));
          });
        } else {
          // 방 전체 브로드캐스트 (join/leave/mute_state 등) — 나 제외
          const { rows: members } = await query(
            'SELECT user_id FROM room_members WHERE room_id=$1', [roomId]
          );
          const memberSet = new Set(members.map(r => r.user_id));
          wss.clients.forEach(c => {
            if (c === ws || c.readyState !== WebSocket.OPEN) return;
            const s = sessions.get(c);
            if (s && memberSet.has(s.userId)) c.send(JSON.stringify(payload));
          });
        }
        break;
      }
    }
  });
  ws.on('close', async () => {
    const sess = sessions.get(ws)
    if (sess) {
      // [NEW 2026-06-25] 연결 끊김(탭 강제종료 등) 시, 이 유저가 녹취 중이던 개별 egress 를 보관·저장.
      //   '나가기' 버튼은 leave 핸들러가 처리하지만, 탭 종료 등으로 leave 신호가 없을 때를 대비.
      try {
        for (const [k, v] of Array.from(_recPartEgress.entries())) {
          if (k.endsWith('::' + sess.userId) && v && v.roomId) {
            _stopAndArchivePartEgress(v.roomId, sess.userId).catch(() => {})
          }
        }
      } catch {}
      // [NEW 2026-06-25] 이 연결이 보유한 미디어 세션이면 레지스트리 정리(유령 세션 방지).
      //   같은 유저의 다른 기기가 보유 중이면 건드리지 않음(deviceId 일치 시에만 삭제).
      try {
        const _cur = activeMediaSessions.get(String(sess.userId))
        if (_cur && _cur.deviceId === (ws._deviceId || null)) {
          activeMediaSessions.delete(String(sess.userId))
        }
      } catch {}
      // [FIX] WS 연결 끊김 → 해당 유저의 active 영상 세션 자동 종료
      try {
        const { rows: activeSessions } = await query(
          `UPDATE video_sessions SET status='ended', ended_at=NOW()
           WHERE user_id=$1 AND status='active'
           RETURNING room_id`,
          [sess.userId]
        )
        // 영향받은 방들에 참가자 수 업데이트 브로드캐스트
        for (const { room_id } of activeSessions) {
          const { rows: active } = await query(
            `SELECT user_id FROM video_sessions WHERE room_id=$1 AND status='active'`,
            [room_id]
          ).catch(() => ({ rows: [] }))
          await broadcast(room_id, {
            type: 'video_participants_update',
            roomId: room_id,
            count: active.length,
            userIds: active.map(r => r.user_id),
          }).catch(() => {})
        }
      } catch(e) {
        log.warn('[WS close] video_sessions 정리 실패:', e.message)
      }
    }
    const _ds = sessions.get(ws)
    if (_ds?.userId) {
      _removeOnline(ws, _ds.userId)
      backgroundUsers.delete(String(_ds.userId))  // [NEW] 백그라운드 Set 정리
      // [NEW 2026-04-24] 마지막 연결 해제 시 상태 정리
      const stillOnline = onlineByUser.get(String(_ds.userId))
      if (!stillOnline || stillOnline.size === 0) {
        _setUserStatus(_ds.userId, null)
      }
    }
    sessions.delete(ws)
    broadcastOnline()
  });
});

process.on('SIGTERM', () => {
  log.debug('📴 SIGTERM — 종료 중...');
  server.close(async () => { await pool.end(); process.exit(0); });
});


// ══════════════════════════════════════════════════════════════
//  그룹 채팅 추가 API
// ══════════════════════════════════════════════════════════════

// GET /api/rooms/:roomId/members
// GET /api/rooms/:roomId — 방 단건 조회 (member_joined 후 클라이언트 방 정보 즉시 반영용)
app.get('/api/rooms/:roomId', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT r.id, r.name, r.type, r.created_by,
              ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
       FROM rooms r
       JOIN room_members rm2 ON rm2.room_id=r.id AND rm2.user_id=$2
       WHERE r.id=$1`,
      [req.params.roomId, req.user.id]
    )
    if (!rows.length) return res.status(404).json({ error: '방을 찾을 수 없습니다' })
    res.json(rows[0])
  } catch(e) {
    log.error('[room/single]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

app.get('/api/rooms/:roomId/members', auth, async (req, res) => {
  const { roomId } = req.params
  try {
    const { rows: isMember } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2',
      [roomId, req.user.id]
    )
    if (!isMember.length) return res.status(403).json({ error: '접근 권한 없음' })
    // 현재 멤버
    const { rows } = await query(
      `SELECT u.id, u.username, u.email, u.alias_seq, u.avatar_base64, t.member_type, t.tenant_type,
              t.id AS tenant_id, t.tenant_name,
              rm.joined_at
       FROM room_members rm
       JOIN users u ON u.id = rm.user_id
       JOIN tenants t ON t.id = u.tenant_id
       WHERE rm.room_id = $1
       ORDER BY rm.joined_at ASC`,
      [roomId]
    )
    // 초대 대기 중(pending) 유저 id도 포함 → 프론트에서 목록 제외 처리
    const { rows: pendingRows } = await query(
      `SELECT invitee_id AS id FROM invitations
       WHERE room_id = $1 AND status = 'pending'`,
      [roomId]
    )
    const pendingIds = pendingRows.map(r => r.id)

    res.json({
      members: rows.map(r => ({
        id: r.id, username: r.username,
        displayName: userDisplayName(r.username, r.alias_seq||0),
        email: r.email,
        avatarUrl: r.avatar_base64 || null,
        tenantId: r.tenant_id, tenantName: r.tenant_name,
        joinedAt: r.joined_at,
        aliasSeq: r.alias_seq||0, memberType: r.member_type||1,
      })),
      pendingIds,
    })
  } catch (e) {
    log.error('[room-members]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// POST /api/rooms/:roomId/members
app.post('/api/rooms/:roomId/members', auth, async (req, res) => {
  // 비회원은 멤버 추가 불가
  if (await isNonMember(req.user.id))
    return res.status(403).json({ error: '비회원은 멤버를 추가할 수 없습니다.' })
  const { roomId } = req.params
  const { memberIds } = req.body
  if (!memberIds || !memberIds.length)
    return res.status(400).json({ error: '추가할 멤버를 선택하세요' })
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: isMember } = await client.query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2',
      [roomId, req.user.id]
    )
    if (!isMember.length) { await client.query('ROLLBACK'); return res.status(403).json({ error: '권한 없음' }) }
    const toAdd = []
    for (const uid of memberIds) {
      // 이미 멤버인지 확인
      const { rows } = await client.query(
        'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, uid]
      )
      if (rows.length) continue
      // 유효성 검증: 비활성 테넌트·잠금·미승인·외부공개 여부
      // [FIX 2026-04-24] 파트너 테넌트(member_type=9) 소속은 is_external_visible 무관하게 추가 허용
      //                   이전: 파트너 자체 is_external_visible=FALSE면 초대 실패 이슈
      const { rows: chk } = await client.query(
        `SELECT u.id FROM users u JOIN tenants t ON t.id=u.tenant_id
         WHERE u.id=$1 AND u.is_approved=TRUE AND u.is_active=TRUE
           AND t.is_active=TRUE
           AND (
             u.tenant_id=$2
             OR t.member_type=9
             OR (
               u.is_external_visible=TRUE
               AND t.is_external_visible=TRUE
             )
           )`,
        [uid, req.user.tenantId]
      )
      if (chk.length) toAdd.push(uid)
    }
    if (toAdd.length > 0) {
      const values = toAdd.map((uid, i) => `($1,$${i+2})`).join(',')
      await client.query(
        `INSERT INTO room_members (room_id, user_id) VALUES ${values}`,
        [roomId, ...toAdd]
      )
    }
    await client.query('COMMIT')
    res.json({ message: `${toAdd.length}명 추가됨`, added: toAdd.length })

    // [FIX] 추가된 멤버에게 WS 알림 + 시스템 메시지 브로드캐스트
    if (toAdd.length > 0) {
      const actorName = cleanDisplayName(req.user.displayName, req.user.username)
      const { rows: roomRows } = await query('SELECT name, type FROM rooms WHERE id=$1', [roomId])
      const roomType = roomRows[0]?.type || 'group'

      // 초대된 멤버 이름 목록 수집
      const targetNames = []
      for (const uid of toAdd) {
        const { rows: targetRows } = await query(
          'SELECT username, alias_seq FROM users WHERE id=$1', [uid]
        )
        targetNames.push(
          targetRows[0]
            ? userDisplayName(targetRows[0].username, targetRows[0].alias_seq || 0)
            : '알 수 없음'
        )
      }

      // 시스템 메시지 1개로 통합: "ㅁㅁㅁ, ㅁㅁㅁ님을 초대했습니다"
      await insertSystemMsg(roomId, req.user.id, actorName,
        targetNames.length === 1 ? 'invited' : 'invited_bulk',
        { targetName: targetNames.join(', ') }
      )

      // 추가된 유저에게 개별 room_invitation WS 직접 전송 (방 목록 즉시 갱신)
      const { rows: updatedMembers } = await query(
        'SELECT user_id FROM room_members WHERE room_id=$1', [roomId]
      )
      const memberList = updatedMembers.map(r => r.user_id)

      for (const uid of toAdd) {
        wss.clients.forEach(c => {
          if (c.readyState !== WebSocket.OPEN) return
          const sess = sessions.get(c)
          if (sess?.userId !== uid) return
          // 방 전체 정보 전달 → 클라이언트가 rooms 목록에 즉시 추가
          c.send(JSON.stringify({
            type: 'member_joined',
            roomId,
            userId: uid,
            members: memberList,
            inviterName: actorName,
            roomName: roomRows[0]?.name,
          }))
        })
      }

      // [FIX 2026-06-25] 기존 멤버(초대자 포함) 전원에게도 멤버목록 갱신 broadcast.
      //   기존엔 새 가입자에게만 member_joined 를 보내 초대자/기존멤버의 우측 패널이
      //   실시간 동기화되지 않던 문제 → room_members_updated 로 전체 방에 통지.
      try {
        const { rows: infos } = await query(
          `SELECT u.id, u.username, u.alias_seq, t.tenant_name AS "tenantName"
             FROM users u JOIN tenants t ON t.id = u.tenant_id
            WHERE u.id::text = ANY($1::text[])`,
          [memberList.map(String)]
        )
        const userInfos = infos.map(r => ({
          id: r.id,
          username: userDisplayName(r.username, r.alias_seq || 0),
          tenantName: r.tenantName,
        }))
        await broadcast(roomId, { type: 'room_members_updated', roomId, members: memberList, userInfos })
      } catch (e) { log.warn('[add-members room_members_updated]', e?.message) }
    }
  } catch (e) {
    await client.query('ROLLBACK')
    log.error('[add-members]', e)
    res.status(500).json({ error: '서버 오류' })
  } finally { client.release() }
})

// POST /api/rooms/:roomId/invite  — 초대 생성 (room_members에 직접 넣지 않음)
app.post('/api/rooms/:roomId/invite', auth, async (req, res) => {
  // 비회원 초대 제한: 비회원은 타인을 초대할 수 없음
  if (await isNonMember(req.user.id))
    return res.status(403).json({ error: '비회원은 다른 사람을 초대할 수 없습니다.' })
  const { roomId } = req.params
  const { memberIds } = req.body
  if (!memberIds?.length) return res.status(400).json({ error: '초대할 멤버를 선택하세요' })

  const { rows: isMember } = await query(
    'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, req.user.id]
  )
  if (!isMember.length) return res.status(403).json({ error: '권한 없음' })

  const { rows: room } = await query('SELECT id, name, type FROM rooms WHERE id=$1', [roomId])

  // ── 초대자 정보 먼저 조회 (direct→group 전환 시 자동 방이름 부여용) ──
  const { rows: inviter } = await query(
    'SELECT username, alias_seq, t.tenant_name FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1',
    [req.user.id]
  )
  const inviterName = inviter[0]
    ? userDisplayName(inviter[0].username, inviter[0].alias_seq || 0)
    : '알 수 없음'

  // ── [Step1] direct 방에 멤버 초대 시 즉시 group 전환 + 자동 방이름 부여 ──
  const wasDirectRoom = room[0]?.type === 'direct'
  if (wasDirectRoom) {
    // [FIX] 초대한 사람이 방장 · 방 이름 = "{초대자명}/그룹방"
    const autoGroupName = `${inviterName}/그룹방`
    await query(
      `UPDATE rooms SET type='group', created_by=$1, name=$2 WHERE id=$3`,
      [req.user.id, autoGroupName, roomId]
    )
    log.info(`[invite] direct→group 전환 roomId:${roomId} 방장:${req.user.id} 이름:"${autoGroupName}"`)
  }

  const created = []
  const inviteTargets = []  // { invitationId, inviteeId, targetName }
  let blockedCount = 0       // [수정] 정책 차단된 대상 수 집계

  for (const uid of memberIds) {
    // 이미 방 멤버면 스킵
    const { rows: already } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, uid]
    )
    if (already.length) continue

    // 초대 대상자 유효성 검증 (비활성 테넌트, 잠금/미승인 유저, 외부공개 여부)
    const { rows: targetCheck } = await query(
      `SELECT u.id, t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id
       WHERE u.id=$1 AND u.is_approved=TRUE AND u.is_active=TRUE
         AND t.is_active=TRUE
         AND (
           u.tenant_id=$2
           OR (
             u.is_external_visible=TRUE
             AND (t.is_external_visible=TRUE OR t.member_type=9)
           )
         )`,
      [uid, req.user.tenantId]
    )
    if (!targetCheck.length) continue  // 유효하지 않은 대상자 스킵

    // ── DB 접근 정책 체크 (그룹 초대) ────────────────────────
    const inviterPolicy = getPolicy(Number(req.user.memberType ?? 1), Number(targetCheck[0].member_type ?? 1))
    if (!inviterPolicy.allow_group) { blockedCount++; continue }  // [수정] 차단 수 집계

    try {
      const { rows } = await query(
        `INSERT INTO invitations (room_id, inviter_id, invitee_id)
         VALUES ($1,$2,$3)
         ON CONFLICT (room_id, invitee_id) DO UPDATE SET status='pending', created_at=NOW()
         RETURNING id`,
        [roomId, req.user.id, uid]
      )
      if (rows.length) {
        const { rows: targetRows } = await query('SELECT username, alias_seq FROM users WHERE id=$1', [uid])
        const targetName = targetRows[0] ? userDisplayName(targetRows[0].username, targetRows[0].alias_seq||0) : '알 수 없음'
        created.push({ invitationId: rows[0].id, inviteeId: uid })
        inviteTargets.push({ invitationId: rows[0].id, inviteeId: uid, targetName })
      }
    } catch (_) {}
  }

  // HTTP 응답 먼저 전송
  // [수정] blocked 필드 추가 — 정책으로 차단된 대상 수를 클라이언트에 알림
  res.json({
    message: `${created.length}명에게 초대를 보냈습니다`,
    invited: created.length,
    blocked: blockedCount,
    convertedToGroup: wasDirectRoom,  // 클라이언트 즉시 반영용
    newName: wasDirectRoom ? `${inviterName}/그룹방` : undefined,  // [AUTO-NAME] 전환 시 자동 부여된 방 이름
  })

  // 클라이언트가 currentRoom 세팅 완료 후 WS 메시지가 도착하도록 딜레이
  await new Promise(r => setTimeout(r, 300))

  // ── [Step1] direct→group 전환 WS broadcast ──
  if (wasDirectRoom) {
    await broadcast(roomId, {
      type:          'room_type_changed',
      roomId,
      newType:       'group',
      newName:       `${inviterName}/그룹방`,  // [AUTO-NAME] 방 이름도 함께 브로드캐스트
      changedBy:     req.user.id,
      changedByName: cleanDisplayName(req.user.displayName, req.user.username),
    })
    await insertSystemMsg(
      roomId, req.user.id,
      cleanDisplayName(req.user.displayName, req.user.username),
      'converted_to_group',
      { targetName: cleanDisplayName(req.user.displayName, req.user.username) }
    ).catch(() => {})
  }

  // ── [개선] 시스템 메시지 묶음 처리 — 여러 명 초대 시 1줄로 ──
  if (inviteTargets.length > 0) {
    const names = inviteTargets.map(t => t.targetName)
    const MAX_SHOW = 3
    const displayNames = names.slice(0, MAX_SHOW).join('·')
    const extra = names.length > MAX_SHOW ? ` 외 ${names.length - MAX_SHOW}명` : ''
    const combinedName = `${displayNames}${extra}`
    await insertSystemMsg(
      roomId,
      req.user.id,
      cleanDisplayName(req.user.displayName, req.user.username),
      'invited_bulk',
      { targetName: combinedName, count: inviteTargets.length }
    )
  }

  // WS 초대 알림 — 개별 발송 (알림은 개인별로)
  for (const t of inviteTargets) {
    // [버그수정] 현재 방 멤버 목록 조회 — 수신자가 멤버 수 즉시 표시하도록
    const { rows: curMembers } = await query(
      'SELECT user_id FROM room_members WHERE room_id=$1', [roomId]
    )
    let inviteSentViaWs = false
    wss.clients.forEach(c => {
      if (c.readyState !== WebSocket.OPEN) return
      const sess = sessions.get(c)
      if (sess?.userId === t.inviteeId) {
        c.send(JSON.stringify({
          type: 'room_invitation',
          invitation: {
            id: t.invitationId,
            roomId,
            roomName: room[0]?.name,
            inviterName: inviter[0]?.username,
            inviterTenant: inviter[0]?.tenant_name,
            inviterId: req.user.id,                      // [버그수정] isSelfInvite 필터링용
            members: curMembers.map(r => r.user_id),     // [버그수정] 수신자 멤버 0명 방지
            createdAt: new Date().toISOString(),
          },
        }))
        inviteSentViaWs = true
      }
    })
    // 오프라인 수신자 → Web Push
    if (!inviteSentViaWs) {
      sendPush(t.inviteeId, {
        title: `${inviter[0]?.username || '누군가'}님이 초대했습니다`,
        body:  room[0]?.name || '채팅방 초대가 도착했습니다.',
        tag:   `invite-${t.invitationId}`,
        url:   '/chat',
      }).catch(() => {})
    }
  }
})

// GET /api/invitations/pending  — 내 미응답 초대 목록
app.get('/api/invitations/pending', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT i.id,
              i.room_id       AS "roomId",
              r.name          AS "roomName",
              u.username      AS "inviterName",
              t.tenant_name   AS "inviterTenant",
              i.created_at    AS "createdAt"
       FROM invitations i
       JOIN rooms   r ON r.id = i.room_id
       JOIN users   u ON u.id = i.inviter_id
       JOIN tenants t ON t.id = u.tenant_id
       WHERE i.invitee_id = $1
         AND i.status = 'pending'
       ORDER BY i.created_at DESC`,
      [req.user.id]
    )
    res.json(rows)
  } catch (e) {
    log.error('[invitations/pending]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// POST /api/invitations/:id/accept
app.post('/api/invitations/:id/accept', auth, async (req, res) => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `UPDATE invitations SET status='accepted', responded_at=NOW()
       WHERE id=$1 AND invitee_id=$2 AND status='pending'
       RETURNING room_id`,
      [req.params.id, req.user.id]
    )
    if (!rows.length) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: '유효하지 않은 초대입니다' })
    }
    const roomId = rows[0].room_id

    await client.query(
      'INSERT INTO room_members (room_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [roomId, req.user.id]
    )

    // ── [신규] 1:1 방(direct)에서 초대가 수락되면 group으로 전환 ──
    // 전환 조건: 현재 room.type이 'direct'인 경우 (첫 수락 시점에만 발생)
    const { rows: roomCheck } = await client.query(
      `SELECT type FROM rooms WHERE id=$1`, [roomId]
    )
    const wasDirectRoom = roomCheck[0]?.type === 'direct'
    if (wasDirectRoom) {
      await client.query(
        `UPDATE rooms SET type='group' WHERE id=$1`, [roomId]
      )
    }

    // 방 정보 조회 (클라이언트에 반환)
    const { rows: roomRows } = await client.query(
      `SELECT r.*, ARRAY(SELECT rm.user_id FROM room_members rm WHERE rm.room_id=r.id) AS members
       FROM rooms r WHERE r.id=$1`,
      [roomId]
    )
    await client.query('COMMIT')

    // 갱신된 멤버 목록
    const { rows: memberRows } = await client.query(
      'SELECT user_id FROM room_members WHERE room_id=$1', [roomId]
    )
    const updatedMembers = memberRows.map(r => r.user_id)

    // ① 수락 시스템 메시지 삽입 + 전체 방 멤버에게 WS 브로드캐스트
    await insertSystemMsg(roomId, req.user.id, cleanDisplayName(req.user.displayName, req.user.username), 'accepted',
      { targetName: cleanDisplayName(req.user.displayName, req.user.username) })

    // ② member_joined — 전체 방 멤버에게 멤버 목록 갱신
    // [FIX] userInfo 포함: 클라이언트 users 스토어에 신규 멤버 정보 즉시 merge
    await broadcast(roomId, {
      type: 'member_joined',
      roomId,
      userId: req.user.id,
      username: req.user.username,
      members: updatedMembers,
      userInfo: {
        id:         req.user.id,
        username:   req.user.username,
        displayName: req.user.displayName || req.user.username,
        aliasSeq:   req.user.aliasSeq  || 0,
        tenantId:   req.user.tenantId,
        tenantName: req.user.tenantName,
        avatarUrl:  req.user.avatarUrl  || null,
      },
    })

    // ③ [신규] direct→group 전환 시 WS 이벤트 브로드캐스트
    if (wasDirectRoom) {
      await broadcast(roomId, {
        type: 'room_type_changed',
        roomId,
        newType: 'group',
        newHostId: req.user.id,  // [FIX]
        changedBy: req.user.id,
        changedByName: cleanDisplayName(req.user.displayName, req.user.username),
      })
      // 전환 시스템 메시지
      await insertSystemMsg(roomId, req.user.id,
        cleanDisplayName(req.user.displayName, req.user.username),
        'converted_to_group', {
          targetName: cleanDisplayName(req.user.displayName, req.user.username)
        }
      ).catch(() => {})
    }

    // ④ 초대자가 오프라인이면 수락 결과 push 전송
    const { rows: invRows } = await query(
      `SELECT inviter_id FROM invitations WHERE id=$1 LIMIT 1`, [req.params.id]
    ).catch(() => ({ rows: [] }))
    if (invRows.length) {
      const inviterId = invRows[0].inviter_id
      const isInviterOnline = onlineByUser.has(String(inviterId))
      if (!isInviterOnline) {
        sendPush(inviterId, {
          title: `${req.user.username}님이 초대를 수락했습니다`,
          body:  roomRows[0]?.name || '채팅방에 참여했습니다.',
          tag:   `accept-${roomId}`,
          url:   '/chat',
        }).catch(() => {})
      }
    }

    res.json({ message: '참여 완료', roomId, room: roomRows[0] })
  } catch (e) {
    await client.query('ROLLBACK')
    log.error('[invite-accept]', e)
    res.status(500).json({ error: '서버 오류' })
  } finally { client.release() }
})

// POST /api/invitations/:id/reject
app.post('/api/invitations/:id/reject', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE invitations SET status='rejected', responded_at=NOW()
       WHERE id=$1 AND invitee_id=$2 AND status='pending'
       RETURNING room_id`,
      [req.params.id, req.user.id]
    )
    if (rows.length) {
      const roomId = rows[0].room_id
      const { rows: invRows } = await query(
        `SELECT inviter_id FROM invitations WHERE id=$1`, [req.params.id]
      )
      const msg = await insertSystemMsg(roomId, req.user.id, cleanDisplayName(req.user.displayName, req.user.username), 'rejected',
        { targetName: cleanDisplayName(req.user.displayName, req.user.username) })
      // [버그수정] 방장 + 거절자 본인 모두에게 전송 (거절자는 room_members 미포함이라 broadcast 제외됨)
      const notifyUserIds = new Set([req.user.id])
      if (invRows.length) notifyUserIds.add(invRows[0].inviter_id)
      wss.clients.forEach(c => {
        if (c.readyState !== WebSocket.OPEN) return
        const sess = sessions.get(c)
        if (notifyUserIds.has(sess?.userId)) {
          c.send(JSON.stringify({ type: 'message', message: msg }))
        }
      })
    }
    res.json({ message: '거절 완료' })
  } catch (e) {
    log.error('[invitation-reject]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// DELETE /api/invitations/:id/cancel — 초대 취소 (방장만, pending 상태만)
app.delete('/api/invitations/:id/cancel', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT i.id, i.room_id FROM invitations i
       JOIN rooms r ON r.id = i.room_id
       JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = $2
       WHERE i.id=$1 AND (r.created_by=$2 OR r.created_by IS NULL) AND i.status='pending'`,
      [req.params.id, req.user.id]
    )
    if (!rows.length) return res.status(403).json({ error: '취소 권한 없음 또는 이미 처리된 초대입니다' })
    await query('DELETE FROM invitations WHERE id=$1', [req.params.id])
    res.json({ message: '초대 취소 완료' })
  } catch (e) {
    log.error('[invitation-cancel]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// DELETE /api/rooms/:roomId/members/me  (반드시 :userId 보다 먼저 등록)
app.delete('/api/rooms/:roomId/members/me', auth, async (req, res) => {
  const { roomId } = req.params
  try {
    // 방 정보 먼저 조회 (type + 요청자 여부 확인)
    const { rows: roomRows } = await query('SELECT type, created_by FROM rooms WHERE id=$1', [roomId])
    if (!roomRows.length) return res.status(404).json({ error: '방을 찾을 수 없습니다' })
    const roomType = roomRows[0].type

    // ── [NEW] pending_sent 상태에서 요청자(A)가 나가는 경우 → 요청 취소 처리 ──
    if (roomType === 'direct' && roomRows[0].created_by === req.user.id) {
      // 내가 요청자(created_by)이고 pending 상태인지 확인
      const { rows: crRows } = await query(
        `SELECT id, target_id FROM chat_requests
         WHERE requester_id=$1 AND status='pending'
           AND target_id IN (SELECT user_id FROM room_members WHERE room_id=$2 AND user_id!=$1)`,
        [req.user.id, roomId]
      )
      // [FIX Bug1] chat_requests 없어도 rooms.status='pending_sent'이면 취소 처리
      const { rows: roomStatusRows } = await query(
        `SELECT status FROM rooms WHERE id=$1`, [roomId]
      )
      const isPendingRoom = ['pending','pending_sent'].includes(roomStatusRows[0]?.status)

      if (crRows.length || isPendingRoom) {
        let targetId = crRows[0]?.target_id
        if (!targetId) {
          const { rows: otherRows } = await query(
            `SELECT user_id FROM room_members WHERE room_id=$1 AND user_id!=$2 LIMIT 1`,
            [roomId, req.user.id]
          )
          targetId = otherRows[0]?.user_id
        }
        if (crRows.length) {
          await query(
            `UPDATE chat_requests SET status='cancelled', responded_at=NOW() WHERE id=$1`,
            [crRows[0].id]
          )
        }
        const actorName = cleanDisplayName(req.user.displayName, req.user.username)
        await insertSystemMsg(roomId, req.user.id, actorName, 'system',
          { text: `${actorName}님이 채팅 요청을 취소했습니다.` })
        if (targetId) {
          sendToUser(targetId, {
            type:      'direct_request_cancelled',
            roomId,
            requesterId: req.user.id,
            requesterName: actorName,
          })
        }
        sendToUser(req.user.id, {
          type:   'request_cancelled_ack',
          roomId,
        })
        // [FIX] room_members 삭제 금지 — 멤버십 유지해야 재요청 시 방 재사용 가능
        await query(`UPDATE rooms SET status='request_cancelled', created_by=NULL WHERE id=$1`, [roomId])
        return res.json({ message: '채팅 요청이 취소되었습니다', cancelled: true })
      }
    }

    const { rowCount } = await query(
      'DELETE FROM room_members WHERE room_id=$1 AND user_id=$2',
      [roomId, req.user.id]
    )

    // [Fix] 나간 이력 기록 → 방 재사용 식별에 활용
    await query(
      `INSERT INTO room_left_history (room_id, user_id, left_at)
       VALUES ($1,$2,NOW())
       ON CONFLICT (room_id, user_id) DO UPDATE SET left_at=NOW()`,
      [roomId, req.user.id]
    ).catch(() => {})
    if (!rowCount) return res.status(404).json({ error: '해당 방의 멤버가 아닙니다' })

    const { rows } = await query(
      'SELECT COUNT(*) AS cnt FROM room_members WHERE room_id=$1', [roomId]
    )

    if (Number(rows[0].cnt) === 0) {
      if (roomType === 'direct') {
        // [FIX ②] 1:1방: 모두 나가면 status='closed' (비활성화) + 이력 보존
        const actorName2 = cleanDisplayName(req.user.displayName, req.user.username)
        await insertSystemMsg(roomId, req.user.id, actorName2, 'left', { targetName: actorName2 })
        await query(`UPDATE rooms SET status='closed', created_by=NULL WHERE id=$1`, [roomId])
        // 상대방(이미 없지만 혹시 연결된 WS) 에게 방 비활성화 알림
        await broadcast(roomId, { type: 'room_closed', roomId })
      } else {
        // 그룹방: 마지막 멤버가 나가면 방+메시지 삭제
        await query('DELETE FROM messages WHERE room_id=$1', [roomId])
        await query('DELETE FROM rooms WHERE id=$1', [roomId])
      }
    } else if (roomType === 'direct') {
      // ── 1:1 채팅방 나가기 플로우 ──────────────────────────
      // 1) 상대방 userId 조회 (room_members에 아직 남아있는 멤버)
      const { rows: remainingRows } = await query(
        'SELECT user_id FROM room_members WHERE room_id=$1', [roomId]
      )
      const otherUserId = remainingRows[0]?.user_id

      // 2) 시스템 메시지 삽입 (broadcast로 상대방에게도 전달됨)
      const actorName = cleanDisplayName(req.user.displayName, req.user.username)
      await insertSystemMsg(roomId, req.user.id, actorName, 'left', { targetName: actorName })

      // [FIX] 상대방이 나간 경우에도 DB status를 'closed'로 업데이트
      // → 재요청 시 서버가 기존 방을 찾을 수 있게 함 (없으면 새 방 생성됨)
      await query(`UPDATE rooms SET status='closed', created_by=NULL WHERE id=$1`, [roomId])

      // 3) WS: member_left → 상대방(B)에게 전송 + 방 이름도 갱신
      if (otherUserId) {
        // [FIX ②] 남은 멤버에게 파트너 이름 재전달 (본인 이름으로 표시되던 버그 수정)
        sendToUser(otherUserId, {
          type: 'member_left',
          roomId,
          userId: req.user.id,
          partnerName: actorName,   // 나간 사람 이름 → 클라이언트가 room.name 업데이트
        })
      }
    } else {
      // ── 그룹 채팅방 나가기 플로우 ─────────────────────────
      // 방장이 나가는 경우 → 가장 먼저 참여한 멤버에게 자동 이전
      const { rows: roomInfo } = await query('SELECT created_by FROM rooms WHERE id=$1', [roomId])
      if (roomInfo.length && roomInfo[0].created_by === req.user.id) {
        const { rows: nextHost } = await query(
          `SELECT user_id FROM room_members WHERE room_id=$1 AND user_id!=$2
           ORDER BY joined_at ASC LIMIT 1`, [roomId, req.user.id]
        )
        if (nextHost.length) {
          await query('UPDATE rooms SET created_by=$1 WHERE id=$2', [nextHost[0].user_id, roomId])
          broadcast(roomId, { type: 'host_changed', roomId, newHostId: nextHost[0].user_id })
        }
      }
      // 남은 멤버가 있으면 시스템 메시지 전송
      await insertSystemMsg(roomId, req.user.id, cleanDisplayName(req.user.displayName, req.user.username), 'left',
      { targetName: cleanDisplayName(req.user.displayName, req.user.username) })
      // 남은 멤버들에게 멤버 목록 갱신 알림
      const { rows: remaining } = await query(
        'SELECT user_id FROM room_members WHERE room_id=$1', [roomId]
      )
      broadcast(roomId, {
        type: 'member_removed',
        roomId,
        userId: req.user.id,
        members: remaining.map(r => r.user_id),
      })
    }
    res.json({ message: '채팅방에서 나갔습니다' })
  } catch (e) {
    log.error('[leave-room]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// DELETE /api/rooms/:roomId/members/:userId  (방장 전용 - 강제 퇴장)
app.delete('/api/rooms/:roomId/members/:userId', auth, async (req, res) => {
  const { roomId, userId } = req.params
  try {
    // 방장 확인
    const { rows: roomRows } = await query('SELECT created_by FROM rooms WHERE id=$1', [roomId])
    if (!roomRows.length) return res.status(404).json({ error: '방을 찾을 수 없습니다' })
    if (roomRows[0].created_by !== req.user.id) return res.status(403).json({ error: '방장만 멤버를 내보낼 수 있습니다' })
    if (userId === req.user.id) return res.status(400).json({ error: '자기 자신은 강제 퇴장할 수 없습니다' })
    const { rowCount } = await query(
      'DELETE FROM room_members WHERE room_id=$1 AND user_id=$2',
      [roomId, userId]
    )

    // [Fix] 나간 이력 기록 → 방 재사용 식별에 활용
    await query(
      `INSERT INTO room_left_history (room_id, user_id, left_at)
       VALUES ($1,$2,NOW())
       ON CONFLICT (room_id, user_id) DO UPDATE SET left_at=NOW()`,
      [roomId, req.user.id]
    ).catch(() => {})
    if (!rowCount) return res.status(404).json({ error: '해당 멤버가 없습니다' })

    // 강퇴 대상 유저 이름 조회
    const { rows: targetRows } = await query('SELECT username, alias_seq FROM users WHERE id=$1', [userId])
    const targetName = targetRows[0] ? userDisplayName(targetRows[0].username, targetRows[0].alias_seq||0) : '알 수 없음'

    // 방 이름 조회 (강퇴 알림에 포함)
    const { rows: kickedRoomRows } = await query('SELECT name FROM rooms WHERE id=$1', [roomId])
    const kickedRoomName = kickedRoomRows[0]?.name || ''

    // 퇴장된 유저에게 kicked 알림 (방 이름·방장 이름 포함 → 클라이언트 강퇴 알림용)
    wss.clients.forEach(c => {
      if (c.readyState !== WebSocket.OPEN) return
      const sess = sessions.get(c)
      if (sess?.userId === userId) {
        c.send(JSON.stringify({ type: 'kicked', roomId, roomName: kickedRoomName, kickerName: req.user.username }))
      }
    })
    // 시스템 메시지: 강퇴 (방장이 내보냄) — broadcast 포함
    await insertSystemMsg(roomId, req.user.id, cleanDisplayName(req.user.displayName, req.user.username), 'kicked',
      { targetName })
    // 방 전체에 멤버 변경 알림 (멤버 목록 갱신)
    const { rows: afterKick } = await query(
      'SELECT user_id FROM room_members WHERE room_id=$1', [roomId]
    )
    broadcast(roomId, {
      type: 'member_removed',
      roomId,
      userId,
      members: afterKick.map(r => r.user_id),
    })
    res.json({ message: '멤버를 내보냈습니다' })
  } catch (e) {
    log.error('[kick-member]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// GET /api/rooms/:roomId/files
app.get('/api/rooms/:roomId/files', auth, async (req, res) => {
  const { roomId } = req.params
  const { q } = req.query
  try {
    const { rows: isMember } = await query(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2',
      [roomId, req.user.id]
    )
    if (!isMember.length) return res.status(403).json({ error: '접근 권한 없음' })
    let sql = `SELECT id, sender_name AS "senderName", file_name AS "fileName",
                      file_size AS "fileSize", file_url AS "fileUrl", created_at AS "createdAt"
               FROM messages
               WHERE room_id=$1 AND msg_type='file' AND file_name IS NOT NULL`
    const params = [roomId]
    if (q) { sql += ` AND file_name ILIKE $2`; params.push(`%${q}%`) }
    sql += ` ORDER BY created_at DESC LIMIT 200`
    const { rows } = await query(sql, params)
    res.json(rows)
  } catch (e) {
    log.error('[room-files]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})




// ══════════════════════════════════════════════════════════════
//  공지사항 API  (/api/notices, /api/admin/notices)
//  [v2 PATCH 2026-04-27] — 사전 작업: 07_notices.sql 적용 필수
// ══════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════
// [v2 PATCH 2026-04-27] 공지사항 (Notices) 라우트 — UUID 기반
// 의존: query, auth, adminAuth, wss, sessions
//
// 위치: server.js 의 `function adminAuth(req, res, next)` 정의 직전
//       (또는 broadcastToTenant 함수가 정의된 이후 어디든)
//
// 사전 작업: 07_notices.sql 마이그레이션 적용 필수
// ════════════════════════════════════════════════════════════════

// ── UUID 검증 유틸 ────────────────────────────────────────────
const NOTICE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ── broadcastToAll 헬퍼 (이미 있으면 중복 정의 주의) ──────────
function broadcastToAll(data, excludeUserId = null) {
  const msg = JSON.stringify(data)
  wss.clients.forEach(ws => {
    if (ws.readyState !== WebSocket.OPEN) return
    const sess = sessions.get(ws)
    if (!sess) return
    if (excludeUserId && sess.userId === excludeUserId) return
    ws.send(msg)
  })
}

// ──────────────────────────────────────────────────────────────
// [USER] GET /api/notices — 활성 공지 목록 (사용자 본인 기준)
// ──────────────────────────────────────────────────────────────
// [NEW 2026-06-23] notices/notice_reads 자동 생성(self-healing) — 07_notices.sql 미적용 환경에서도 조회 가능.
//   수동 마이그레이션과 충돌 없음(IF NOT EXISTS → 이미 있으면 no-op).
// [NEW 2026-06-23] messages 소프트 삭제 컬럼 자동 추가 (self-healing)
async function _ensureMessageSoftDelete() {
  await query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_deleted  BOOLEAN     NOT NULL DEFAULT FALSE`).catch(()=>{})
  await query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at  TIMESTAMPTZ`).catch(()=>{})
  await query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_by  UUID`).catch(()=>{})
  await query(`CREATE INDEX IF NOT EXISTS idx_messages_is_deleted ON messages(is_deleted) WHERE is_deleted=TRUE`).catch(()=>{})
}
_ensureMessageSoftDelete().catch(e => log.warn?.('[soft-delete] 컬럼 추가 실패:', e?.message))

// ── [NEW 2026-06-24] 연락처 개인 별칭 (카톡식 rename) ──────────────────
//   보는 사람(owner)마다 특정 상대(target)에게 자기만 보이는 이름을 붙인다.
//   상대 본인 닉네임(users.username)은 건드리지 않고, 다른 사용자에게도 안 보인다.
//   동명·무소속 파트너 구분 등에 사용. 표시 우선순위: 별칭 > username.
let _contactAliasReady = false
async function _ensureContactAliases() {
  if (_contactAliasReady) return
  await query(`
    CREATE TABLE IF NOT EXISTS contact_aliases (
      owner_user_id  UUID        NOT NULL,
      target_user_id UUID        NOT NULL,
      alias          TEXT        NOT NULL,
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (owner_user_id, target_user_id)
    )`).catch(e => log.warn?.('[contact-alias] 테이블 생성 실패:', e?.message))
  _contactAliasReady = true
}
_ensureContactAliases().catch(() => {})

// GET /api/contact-aliases — 내가 등록한 별칭 전체 { targetUserId: alias }
app.get('/api/contact-aliases', auth, async (req, res) => {
  try {
    await _ensureContactAliases()
    const { rows } = await query(
      `SELECT target_user_id, alias FROM contact_aliases WHERE owner_user_id=$1`,
      [req.user.id]
    )
    const aliases = {}
    for (const r of rows) aliases[String(r.target_user_id)] = r.alias
    res.json({ ok: true, aliases })
  } catch (e) {
    log.error?.('[contact-alias/list]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

// PUT /api/contacts/:targetId/alias — 별칭 설정/변경/해제(빈 값)
app.put('/api/contacts/:targetId/alias', auth, async (req, res) => {
  try {
    await _ensureContactAliases()
    const { targetId } = req.params
    const alias = (req.body?.alias || '').trim().slice(0, 30)
    if (String(targetId) === String(req.user.id))
      return res.status(400).json({ error: '본인에게는 별칭을 설정할 수 없습니다.' })

    if (!alias) {
      await query(
        `DELETE FROM contact_aliases WHERE owner_user_id=$1 AND target_user_id=$2`,
        [req.user.id, targetId]
      )
      return res.json({ ok: true, targetId, alias: null })
    }
    await query(
      `INSERT INTO contact_aliases (owner_user_id, target_user_id, alias, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (owner_user_id, target_user_id)
       DO UPDATE SET alias=EXCLUDED.alias, updated_at=NOW()`,
      [req.user.id, targetId, alias]
    )
    res.json({ ok: true, targetId, alias })
  } catch (e) {
    log.error?.('[contact-alias/put]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})

let _noticeTablesReady = false
async function _ensureNoticeTables() {
  if (_noticeTablesReady) return
  await query(`
    CREATE TABLE IF NOT EXISTS notices (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title           TEXT NOT NULL,
      content         TEXT NOT NULL,
      is_active       BOOLEAN NOT NULL DEFAULT TRUE,
      is_pinned       BOOLEAN NOT NULL DEFAULT FALSE,
      priority        INTEGER NOT NULL DEFAULT 0,
      author_id       UUID,
      author_name     TEXT,
      scope           TEXT NOT NULL DEFAULT 'all',
      scope_tenant_id UUID,
      start_at        TIMESTAMPTZ,
      end_at          TIMESTAMPTZ,
      view_count      INTEGER NOT NULL DEFAULT 0,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`).catch(e => log.warn?.('[공지] notices 테이블 생성:', e?.message))
  await query(`
    CREATE TABLE IF NOT EXISTS notice_reads (
      user_id   UUID NOT NULL,
      notice_id UUID NOT NULL,
      read_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, notice_id)
    )`).catch(e => log.warn?.('[공지] notice_reads 테이블 생성:', e?.message))
  _noticeTablesReady = true
}

app.get('/api/notices', auth, async (req, res) => {
  try {
    await _ensureNoticeTables()
    const userId   = req.user.id
    const tenantId = req.user.tenantId

    const { rows } = await query(
      `SELECT n.id, n.title, n.content, n.is_pinned, n.priority,
              n.author_name, n.scope, n.scope_tenant_id,
              n.start_at, n.end_at, n.created_at, n.updated_at,
              CASE WHEN nr.user_id IS NOT NULL THEN TRUE ELSE FALSE END AS is_read
         FROM notices n
         LEFT JOIN notice_reads nr
           ON nr.notice_id = n.id AND nr.user_id = $1
        WHERE n.is_active = TRUE
          AND (n.start_at IS NULL OR n.start_at <= NOW())
          AND (n.end_at   IS NULL OR n.end_at   >= NOW())
          AND (
            n.scope = 'all'
            OR (n.scope = 'tenant' AND n.scope_tenant_id = $2)
          )
        ORDER BY n.is_pinned DESC, n.priority DESC, n.created_at DESC
        LIMIT 100`,
      [userId, tenantId]
    )
    const out = rows.map(r => ({
      id: r.id, title: r.title, content: r.content,
      isPinned: r.is_pinned, priority: r.priority,
      authorName: r.author_name, scope: r.scope,
      isRead: r.is_read,
      startAt: r.start_at, endAt: r.end_at,
      createdAt: r.created_at, updatedAt: r.updated_at,
    }))
    res.json(out)
  } catch (e) {
    log.error?.('[notices/list]', e)
    res.status(500).json({ error: '공지사항 조회 실패' })
  }
})

// ── [USER] GET /api/notices/unread-count — 안 읽은 공지 수
app.get('/api/notices/unread-count', auth, async (req, res) => {
  try {
    await _ensureNoticeTables()
    const userId   = req.user.id
    const tenantId = req.user.tenantId
    const { rows } = await query(
      `SELECT COUNT(*)::int AS cnt
         FROM notices n
         LEFT JOIN notice_reads nr
           ON nr.notice_id = n.id AND nr.user_id = $1
        WHERE n.is_active = TRUE
          AND nr.user_id IS NULL
          AND (n.start_at IS NULL OR n.start_at <= NOW())
          AND (n.end_at   IS NULL OR n.end_at   >= NOW())
          AND (n.scope = 'all' OR (n.scope = 'tenant' AND n.scope_tenant_id = $2))`,
      [userId, tenantId]
    )
    res.json({ count: rows[0]?.cnt || 0 })
  } catch (e) {
    log.error?.('[notices/unread-count]', e)
    res.status(500).json({ error: '카운트 조회 실패' })
  }
})

// ── [USER] POST /api/notices/:id/read — 읽음 표시
app.post('/api/notices/:id/read', auth, async (req, res) => {
  try {
    const userId   = req.user.id
    const noticeId = String(req.params.id || '')
    if (!NOTICE_UUID_RE.test(noticeId)) {
      return res.status(400).json({ error: 'invalid id' })
    }

    await query(
      `INSERT INTO notice_reads (user_id, notice_id, read_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id, notice_id) DO NOTHING`,
      [userId, noticeId]
    )
    // 조회수 +1 (한 번이라도 읽은 사람만 카운트되도록 ON CONFLICT 후에만)
    await query(`UPDATE notices SET view_count = view_count + 1 WHERE id = $1`, [noticeId])
    res.json({ ok: true })
  } catch (e) {
    log.error?.('[notices/read]', e)
    res.status(500).json({ error: '읽음 처리 실패' })
  }
})

// ──────────────────────────────────────────────────────────────
// [ADMIN] GET /api/admin/notices — 전체 목록 (활성/비활성 모두)
// ──────────────────────────────────────────────────────────────
app.get('/api/admin/notices', adminAuth, async (req, res) => {
  try {
    await _ensureNoticeTables()
    const { rows } = await query(
      `SELECT id, title, content, is_active, is_pinned, priority,
              author_id, author_name, scope, scope_tenant_id,
              view_count, start_at, end_at, created_at, updated_at
         FROM notices
        ORDER BY is_pinned DESC, created_at DESC`
    )
    const out = rows.map(r => ({
      id: r.id, title: r.title, content: r.content,
      isActive: r.is_active, isPinned: r.is_pinned, priority: r.priority,
      authorId: r.author_id, authorName: r.author_name,
      scope: r.scope, scopeTenantId: r.scope_tenant_id,
      viewCount: r.view_count, startAt: r.start_at, endAt: r.end_at,
      createdAt: r.created_at, updatedAt: r.updated_at,
    }))
    res.json(out)
  } catch (e) {
    log.error?.('[admin/notices/list]', e)
    res.status(500).json({ error: '공지사항 조회 실패' })
  }
})

// ── [ADMIN] POST /api/admin/notices — 생성
app.post('/api/admin/notices', adminAuth, async (req, res) => {
  try {
    await _ensureNoticeTables()
    const {
      title, content,
      isActive = true, isPinned = false, priority = 0,
      scope = 'all', scopeTenantId = null,
      startAt = null, endAt = null,
    } = req.body || {}

    if (!title || !content) {
      return res.status(400).json({ error: '제목과 내용을 입력하세요' })
    }
    if (!['all', 'tenant', 'erp'].includes(scope)) {
      return res.status(400).json({ error: 'invalid scope' })
    }
    if (![0, 1, 2].includes(Number(priority))) {
      return res.status(400).json({ error: 'invalid priority' })
    }
    if (scope === 'tenant' && (!scopeTenantId || !NOTICE_UUID_RE.test(scopeTenantId))) {
      return res.status(400).json({ error: 'scope=tenant 인 경우 scopeTenantId 필요' })
    }

    const authorName = req.user.username || '시스템관리자'

    const { rows } = await query(
      `INSERT INTO notices
        (title, content, is_active, is_pinned, priority,
         author_id, author_name, scope, scope_tenant_id, start_at, end_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id, title, is_active`,
      [title, content, !!isActive, !!isPinned, Number(priority),
       req.user.id, authorName, scope, scopeTenantId, startAt, endAt]
    )

    // WS broadcast — 새 공지 발행 (활성 상태일 때만)
    if (rows[0]?.is_active) {
      try {
        broadcastToAll({
          type: 'notice_published',
          notice: { id: rows[0].id, title: rows[0].title }
        })
      } catch (_) {}
    }

    res.json({ ok: true, id: rows[0].id })
  } catch (e) {
    log.error?.('[admin/notices/create]', e)
    res.status(500).json({ error: '저장 실패: ' + e.message })
  }
})

// ── [ADMIN] PUT /api/admin/notices/:id — 수정
app.put('/api/admin/notices/:id', adminAuth, async (req, res) => {
  try {
    const id = String(req.params.id || '')
    if (!NOTICE_UUID_RE.test(id)) {
      return res.status(400).json({ error: 'invalid id' })
    }

    const {
      title, content, isActive, isPinned, priority,
      scope, scopeTenantId, startAt, endAt,
    } = req.body || {}

    const sets = []
    const params = []
    let p = 1
    if (title         !== undefined) { sets.push(`title           = $${p++}`); params.push(title) }
    if (content       !== undefined) { sets.push(`content         = $${p++}`); params.push(content) }
    if (isActive      !== undefined) { sets.push(`is_active       = $${p++}`); params.push(!!isActive) }
    if (isPinned      !== undefined) { sets.push(`is_pinned       = $${p++}`); params.push(!!isPinned) }
    if (priority      !== undefined) { sets.push(`priority        = $${p++}`); params.push(Number(priority)) }
    if (scope         !== undefined) { sets.push(`scope           = $${p++}`); params.push(scope) }
    if (scopeTenantId !== undefined) { sets.push(`scope_tenant_id = $${p++}`); params.push(scopeTenantId) }
    if (startAt       !== undefined) { sets.push(`start_at        = $${p++}`); params.push(startAt) }
    if (endAt         !== undefined) { sets.push(`end_at          = $${p++}`); params.push(endAt) }

    if (sets.length === 0) return res.json({ ok: true })
    // updated_at 은 트리거가 자동 갱신
    params.push(id)

    await query(
      `UPDATE notices SET ${sets.join(', ')} WHERE id = $${p}`, params
    )
    res.json({ ok: true })
  } catch (e) {
    log.error?.('[admin/notices/update]', e)
    res.status(500).json({ error: '수정 실패: ' + e.message })
  }
})

// ── [ADMIN] PATCH /api/admin/notices/:id/toggle — 활성화/중지
app.patch('/api/admin/notices/:id/toggle', adminAuth, async (req, res) => {
  try {
    const id = String(req.params.id || '')
    if (!NOTICE_UUID_RE.test(id)) {
      return res.status(400).json({ error: 'invalid id' })
    }

    const { rows } = await query(
      `UPDATE notices SET is_active = NOT is_active
        WHERE id = $1
        RETURNING id, is_active, title`, [id]
    )
    if (!rows.length) return res.status(404).json({ error: '공지를 찾을 수 없습니다' })

    // 비활성 → 활성 으로 토글되었을 때만 broadcast
    if (rows[0].is_active) {
      try {
        broadcastToAll({
          type: 'notice_published',
          notice: { id: rows[0].id, title: rows[0].title }
        })
      } catch (_) {}
    }
    res.json({ ok: true, isActive: rows[0].is_active })
  } catch (e) {
    log.error?.('[admin/notices/toggle]', e)
    res.status(500).json({ error: '상태 변경 실패' })
  }
})

// ── [ADMIN] DELETE /api/admin/notices/:id — 삭제
app.delete('/api/admin/notices/:id', adminAuth, async (req, res) => {
  try {
    const id = String(req.params.id || '')
    if (!NOTICE_UUID_RE.test(id)) {
      return res.status(400).json({ error: 'invalid id' })
    }

    await query(`DELETE FROM notices WHERE id = $1`, [id])
    res.json({ ok: true })
  } catch (e) {
    log.error?.('[admin/notices/delete]', e)
    res.status(500).json({ error: '삭제 실패' })
  }
})

// ════════════════════════════════════════════════════════════════
// [v2 PATCH] 공지사항 라우트 끝
// ════════════════════════════════════════════════════════════════




// ══════════════════════════════════════════════════════════════
//  사용자 상태 메시지 API  (/api/users/me/status)
//  [v3 PATCH 2026-04-27]
// ══════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════
// [v2 PATCH 2026-04-27] 사용자 상태 메시지 (Status) 라우트
// 의존: query, auth, broadcastToTenant
//
// 위치: server.js 의 적절한 위치 (예: 다른 /api/users/me/* 라우트와 함께)
//
// 사용:
//   PUT /api/users/me/status
//     body: { message: "외근 중", emoji: "🚗", until: "2026-04-27T18:00:00Z" }
//     → 모두 null 이면 상태 해제
// ════════════════════════════════════════════════════════════════

app.put('/api/users/me/status', auth, async (req, res) => {
  try {
    const userId = req.user.id
    const { message, emoji, until } = req.body || {}

    // 검증
    if (message != null && typeof message !== 'string') {
      return res.status(400).json({ error: 'message 는 문자열이어야 합니다' })
    }
    if (message && message.length > 80) {
      return res.status(400).json({ error: '상태 메시지는 80자 이하' })
    }
    if (emoji != null && typeof emoji !== 'string') {
      return res.status(400).json({ error: 'emoji 는 문자열이어야 합니다' })
    }
    if (emoji && emoji.length > 8) {
      return res.status(400).json({ error: '이모지는 8자 이하' })
    }
    let untilTs = null
    if (until) {
      const d = new Date(until)
      if (isNaN(d.getTime())) {
        return res.status(400).json({ error: 'until 형식 오류' })
      }
      untilTs = d.toISOString()
    }

    await query(
      `UPDATE users
          SET status_message = $1,
              status_emoji   = $2,
              status_until   = $3
        WHERE id = $4`,
      [message || null, emoji || null, untilTs, userId]
    )

    // WS broadcast — 같은 테넌트 사용자에게 변경 알림
    try {
      const { rows } = await query(
        `SELECT tenant_id FROM users WHERE id = $1`, [userId]
      )
      if (rows[0]?.tenant_id) {
        broadcastToTenant(rows[0].tenant_id, {
          type: 'user_status_changed',
          userId,
          statusMessage: message || null,
          statusEmoji:   emoji || null,
          statusUntil:   untilTs,
        })
      }
    } catch (e) {
      log.warn?.('[status] broadcast failed:', e.message)
    }

    res.json({
      ok: true,
      statusMessage: message || null,
      statusEmoji:   emoji || null,
      statusUntil:   untilTs,
    })
  } catch (e) {
    log.error?.('[users/status]', e)
    res.status(500).json({ error: '상태 변경 실패: ' + e.message })
  }
})




// ══════════════════════════════════════════════════════════════
//  메시지 이모지 반응 API  (/api/messages/:msgId/reactions)
//  [v3 PATCH 2026-04-28]
// ══════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════
// [v3 PATCH 2026-04-28] 메시지 이모지 반응 (Reactions) 라우트
// 의존: query, auth, broadcastToTenant 또는 broadcastToRoom 존재
// 사전: 02_messaging.sql 의 message_reactions 테이블
// ════════════════════════════════════════════════════════════════

// UUID 검증 정규식 (notices 패치에서 정의됨, 없으면 다시 정의)
// const NOTICE_UUID_RE = /^[0-9a-f]{8}-...$/   ← 이미 있음

// ── broadcastToRoom 헬퍼 (방 멤버에게만 전송) ──
function broadcastToRoom(roomId, data, excludeUserId = null) {
  const msg = JSON.stringify(data)
  wss.clients.forEach(ws => {
    if (ws.readyState !== WebSocket.OPEN) return
    const sess = sessions.get(ws)
    if (!sess) return
    if (excludeUserId && sess.userId === excludeUserId) return
    // 방 구독자에게만
    const subscribed = sess.rooms?.has?.(roomId) || sess.subscribedRooms?.has?.(roomId)
    if (subscribed || !sess.rooms) ws.send(msg)  // rooms set 없으면 전체
  })
}

// ──────────────────────────────────────────────────────────────
// GET /api/messages/:msgId/reactions — 메시지의 반응 목록
// ──────────────────────────────────────────────────────────────
app.get('/api/messages/:msgId/reactions', auth, async (req, res) => {
  try {
    const msgId = String(req.params.msgId || '')
    if (!NOTICE_UUID_RE.test(msgId)) {
      return res.status(400).json({ error: 'invalid id' })
    }
    const { rows } = await query(
      `SELECT mr.emoji, mr.user_id, u.username
         FROM message_reactions mr
         JOIN users u ON u.id = mr.user_id
        WHERE mr.message_id = $1
        ORDER BY mr.created_at`,
      [msgId]
    )
    // 이모지별 그룹핑
    const grouped = {}
    rows.forEach(r => {
      if (!grouped[r.emoji]) grouped[r.emoji] = { emoji: r.emoji, count: 0, users: [] }
      grouped[r.emoji].count++
      grouped[r.emoji].users.push({ id: r.user_id, username: r.username })
    })
    res.json(Object.values(grouped))
  } catch (e) {
    log.error?.('[reactions/list]', e)
    res.status(500).json({ error: '반응 조회 실패' })
  }
})

// ──────────────────────────────────────────────────────────────
// POST /api/messages/:msgId/reactions — 반응 추가
// body: { emoji: "👍" }
// ──────────────────────────────────────────────────────────────
app.post('/api/messages/:msgId/reactions', auth, async (req, res) => {
  try {
    const userId = req.user.id
    const msgId = String(req.params.msgId || '')
    const { emoji } = req.body || {}

    if (!NOTICE_UUID_RE.test(msgId)) {
      return res.status(400).json({ error: 'invalid id' })
    }
    if (!emoji || typeof emoji !== 'string' || emoji.length > 16) {
      return res.status(400).json({ error: 'invalid emoji' })
    }

    // 메시지 존재 + room_id 조회
    const { rows: msgRow } = await query(
      `SELECT room_id FROM messages WHERE id = $1`, [msgId]
    )
    if (!msgRow.length) return res.status(404).json({ error: '메시지를 찾을 수 없음' })
    const roomId = msgRow[0].room_id

    // INSERT (중복 방지)
    await query(
      `INSERT INTO message_reactions (message_id, user_id, emoji)
       VALUES ($1, $2, $3)
       ON CONFLICT (message_id, user_id, emoji) DO NOTHING`,
      [msgId, userId, emoji]
    )

    // WS broadcast — 방 멤버에게 알림
    try {
      broadcastToRoom(roomId, {
        type: 'message_reaction_added',
        messageId: msgId,
        roomId,
        userId,
        emoji,
      })
    } catch (e) {
      log.warn?.('[reactions/add] broadcast failed:', e.message)
    }

    res.json({ ok: true })
  } catch (e) {
    log.error?.('[reactions/add]', e)
    res.status(500).json({ error: '반응 추가 실패: ' + e.message })
  }
})

// ──────────────────────────────────────────────────────────────
// DELETE /api/messages/:msgId/reactions/:emoji — 반응 제거
// ──────────────────────────────────────────────────────────────
app.delete('/api/messages/:msgId/reactions/:emoji', auth, async (req, res) => {
  try {
    const userId = req.user.id
    const msgId = String(req.params.msgId || '')
    const emoji = decodeURIComponent(req.params.emoji || '')

    if (!NOTICE_UUID_RE.test(msgId)) {
      return res.status(400).json({ error: 'invalid id' })
    }
    if (!emoji || emoji.length > 16) {
      return res.status(400).json({ error: 'invalid emoji' })
    }

    // 메시지 room_id 조회 (broadcast 용)
    const { rows: msgRow } = await query(
      `SELECT room_id FROM messages WHERE id = $1`, [msgId]
    )
    if (!msgRow.length) return res.status(404).json({ error: '메시지를 찾을 수 없음' })
    const roomId = msgRow[0].room_id

    await query(
      `DELETE FROM message_reactions
        WHERE message_id = $1 AND user_id = $2 AND emoji = $3`,
      [msgId, userId, emoji]
    )

    try {
      broadcastToRoom(roomId, {
        type: 'message_reaction_removed',
        messageId: msgId,
        roomId,
        userId,
        emoji,
      })
    } catch (e) {
      log.warn?.('[reactions/remove] broadcast failed:', e.message)
    }

    res.json({ ok: true })
  } catch (e) {
    log.error?.('[reactions/remove]', e)
    res.status(500).json({ error: '반응 제거 실패' })
  }
})

// ════════════════════════════════════════════════════════════════
// [v3 PATCH] reactions 라우트 끝
// ════════════════════════════════════════════════════════════════


// ══════════════════════════════════════════════════════════════
//  관리자 API  (/api/admin/*)
// ══════════════════════════════════════════════════════════════

function adminAuth(req, res, next) {
  const hdr = req.headers['authorization'] || ''
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7) : null
  if (!token) return res.status(401).json({ error: '인증 필요' })
  try {
    const payload = require('jsonwebtoken').verify(token, JWT_SECRET)
    if (!payload.isAdmin) {
      log.warn('[adminAuth] 403 — isAdmin=false, email:', payload.email || '?')
      return res.status(403).json({ error: '관리자 권한이 필요합니다' })
    }
    req.user = payload
    next()
  } catch (e) {
    log.warn('[adminAuth] 401 — 토큰 오류:', e.message)
    res.status(401).json({ error: '유효하지 않은 토큰' })
  }
}

// POST /api/admin/login
app.post('/api/admin/login', async (req, res) => {
  // [FIX 2026-04-30 v24] 이메일 대소문자 무시
  const email = normalizeEmail(req.body.email)
  const { password } = req.body
  if (!email || !password) return res.status(400).json({ error: '이메일과 비밀번호를 입력하세요' })
  try {
    const { rows } = await query(
      `SELECT u.id, u.username, u.email, u.password, u.is_active, u.is_locked,
              u.login_fail_count, u.is_admin, u.avatar_base64,
              t.id AS tenant_id, t.tenant_name
       FROM users u JOIN tenants t ON t.id = u.tenant_id
       WHERE u.email = $1`, [email]
    )
    const user = rows[0]
    if (!user || !user.is_admin) return res.status(403).json({ error: '관리자 계정이 아닙니다' })
    if (user.is_active === false) return res.status(403).json({ error: '비활성화된 계정입니다.' })
    if (user.is_locked) return res.status(403).json({ error: '비밀번호 오류 횟수 초과로 잠긴 계정입니다.' })
    const ok = await bcrypt.compare(password, user.password)
    if (!ok) {
      const newFail = user.login_fail_count + 1
      const locked  = newFail >= MAX_FAIL
      await query('UPDATE users SET login_fail_count=$1, is_locked=$2 WHERE id=$3', [newFail, locked, user.id])
      return res.status(401).json({
        error: locked
          ? `로그인 ${MAX_FAIL}회 실패로 계정이 잠겼습니다.`
          : `비밀번호가 올바르지 않습니다. (${MAX_FAIL - newFail}회 남음)`
      })
    }
    await query('UPDATE users SET login_fail_count=0, last_login_at=NOW() WHERE id=$1', [user.id])
    const token = jwt.sign(
      { id:user.id, username:user.username, email:user.email,
        tenantId:user.tenant_id, tenantName:user.tenant_name, isAdmin:true },
      JWT_SECRET, { expiresIn:'24h' }
    )
    res.json({ token, user:{ id:user.id, username:user.username, email:user.email,
      avatarUrl:user.avatar_base64||null, tenantId:user.tenant_id, tenantName:user.tenant_name, isAdmin:true } })
  } catch(e) { log.error('[admin/login]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/admin/dashboard
app.get('/api/admin/dashboard', adminAuth, async (req, res) => {
  try {
    const [sys, tenantStats, recentUsers, activity] = await Promise.all([
      query(`
        SELECT
          (SELECT COUNT(*) FROM tenants WHERE is_active=TRUE)  AS active_tenants,
          (SELECT COUNT(*) FROM tenants WHERE is_active=FALSE) AS inactive_tenants,
          (SELECT COUNT(*) FROM users)                          AS total_users,
          (SELECT COUNT(*) FROM users WHERE is_approved=FALSE) AS pending_users,
          (SELECT COUNT(*) FROM users WHERE is_locked=TRUE)    AS locked_users,
          (SELECT COUNT(*) FROM users WHERE is_active=FALSE)   AS inactive_users,
          (SELECT COUNT(*) FROM rooms WHERE type='direct')     AS direct_rooms,
          (SELECT COUNT(*) FROM rooms WHERE type='group')      AS group_rooms,
          (SELECT COUNT(*) FROM messages)                      AS total_messages,
          (SELECT COUNT(*) FROM notes)                         AS total_notes,
          (SELECT COUNT(*) FROM messages WHERE created_at > NOW()-INTERVAL '24h') AS messages_24h,
          (SELECT COUNT(*) FROM users WHERE created_at  > NOW()-INTERVAL '7d')   AS new_users_7d
      `),
      query(`
        SELECT t.id, t.tenant_name, t.tenant_id, t.is_active,
          COUNT(DISTINCT u.id) AS user_count, COUNT(DISTINCT m.id) AS msg_count, MAX(m.created_at) AS last_msg_at
        FROM tenants t
        LEFT JOIN users u    ON u.tenant_id = t.id
        LEFT JOIN messages m ON m.room_id IN (SELECT r.id FROM rooms r WHERE r.tenant_id = t.id)
        GROUP BY t.id, t.tenant_name, t.tenant_id, t.is_active ORDER BY user_count DESC
      `),
      query(`
        SELECT u.id, u.username, u.email, u.created_at, u.is_approved, t.tenant_name
        FROM users u JOIN tenants t ON t.id = u.tenant_id ORDER BY u.created_at DESC LIMIT 5
      `),
      query(`
        SELECT DATE(created_at) AS day, COUNT(*) AS cnt FROM messages
        WHERE created_at > NOW()-INTERVAL '7d' GROUP BY day ORDER BY day
      `)
    ])
    res.json({ system:sys.rows[0], tenantStats:tenantStats.rows, recentUsers:recentUsers.rows, activity:activity.rows })
  } catch(e) { log.error('[admin/dashboard]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/admin/tenants
app.get('/api/admin/tenants', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT t.*,
        COUNT(DISTINCT u.id) AS user_count,
        COUNT(DISTINCT CASE WHEN u.is_approved=FALSE THEN u.id END) AS pending_count,
        COUNT(DISTINCT CASE WHEN u.is_locked=TRUE    THEN u.id END) AS locked_count,
        COUNT(DISTINCT CASE WHEN u.is_active=FALSE   THEN u.id END) AS inactive_count,
        MAX(u.last_login_at) AS last_activity,
        COUNT(DISTINCT r.id) AS room_count
      FROM tenants t
      LEFT JOIN users u ON u.tenant_id = t.id
      LEFT JOIN rooms r ON r.tenant_id = t.id
      GROUP BY t.id ORDER BY t.tenant_name
    `)
    res.json(rows)
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// POST /api/admin/tenants — 회원사 신규 등록
app.post('/api/admin/tenants', adminAuth, async (req, res) => {
  const { tenant_id, tenant_name, member_type = 1, is_external_visible = false } = req.body
  if (!tenant_id?.trim() || !tenant_name?.trim())
    return res.status(400).json({ error: '코드와 회원사명을 입력하세요' })
  const tid = tenant_id.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '')
  if (!tid) return res.status(400).json({ error: '코드는 영문/숫자만 허용됩니다' })
  try {
    const { rows: dup } = await query('SELECT id FROM tenants WHERE tenant_id=$1', [tid])
    if (dup.length) return res.status(409).json({ error: '이미 사용 중인 코드입니다' })
    const { rows } = await query(
      `INSERT INTO tenants (tenant_id, tenant_name, is_active, tenant_type, is_external_visible)
       VALUES ($1,$2,TRUE,$3,$4) RETURNING *`,
      [tid, tenant_name.trim(), Number(member_type), is_external_visible]
    )
    res.status(201).json(rows[0])
  } catch(e) { log.error('[admin/tenants POST]', e); res.status(500).json({ error: '서버 오류' }) }
})

// PUT /api/admin/tenants/:id/toggle
app.put('/api/admin/tenants/:id/toggle', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE tenants SET is_active = NOT is_active WHERE id=$1 RETURNING *`, [req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: '테넌트를 찾을 수 없습니다' })
    res.json(rows[0])
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// PUT /api/admin/tenants/:id
app.put('/api/admin/tenants/:id', adminAuth, async (req, res) => {
  const { tenant_name, is_external_visible, member_type, is_active } = req.body
  if (tenant_name === undefined && is_external_visible === undefined
      && member_type === undefined && is_active === undefined)
    return res.status(400).json({ error: '변경할 항목을 입력하세요' })
  try {
    const sets = [], params = []
    if (tenant_name?.trim())            { params.push(tenant_name.trim());       sets.push(`tenant_name=$${params.length}`) }
    if (is_external_visible !== undefined){ params.push(is_external_visible);    sets.push(`is_external_visible=$${params.length}`) }
    if (member_type !== undefined)      { params.push(Number(member_type));      sets.push(`tenant_type=$${params.length}`) }
    if (is_active !== undefined)        { params.push(is_active);                sets.push(`is_active=$${params.length}`) }
    params.push(req.params.id)
    const { rows } = await query(
      `UPDATE tenants SET ${sets.join(',')} WHERE id=$${params.length} RETURNING *`, params
    )
    if (!rows.length) return res.status(404).json({ error: '테넌트를 찾을 수 없습니다' })
    res.json(rows[0])
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})


// PUT /api/admin/users/:id/visible — 협업 노출 여부 설정
app.put('/api/admin/users/:id/visible', adminAuth, async (req, res) => {
  const { is_external_visible } = req.body
  if (typeof is_external_visible !== 'boolean')
    return res.status(400).json({ error: 'is_external_visible (boolean) 필요' })
  try {
    const { rows } = await query(
      `UPDATE users SET is_external_visible=$1 WHERE id=$2
       RETURNING id, username, is_external_visible`,
      [is_external_visible, req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: '사용자 없음' })
    res.json(rows[0])
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/admin/users
app.get('/api/admin/users', adminAuth, async (req, res) => {
  const { tenantId, q = '', page = 1, memberType, tenantType, pending, locked, inactive, withdrawal } = req.query
  const limit = 20, offset = (Number(page)-1)*limit
  try {
    const conditions = ['1=1'], params = []
    if (tenantId)    { params.push(tenantId);  conditions.push(`u.tenant_id=$${params.length}`) }
    if (memberType)  { params.push(Number(memberType)); conditions.push(`t.member_type=$${params.length}`) }
    if (tenantType)  { params.push(Number(tenantType)); conditions.push(`t.tenant_type=$${params.length}`) }
    if (q)           { params.push(`%${q}%`);  conditions.push(`(u.username ILIKE $${params.length} OR u.email ILIKE $${params.length})`) }
    if (pending  === 'true') conditions.push(`u.is_approved=FALSE`)
    if (locked   === 'true') conditions.push(`u.is_locked=TRUE`)
    if (inactive === 'true') conditions.push(`u.is_active=FALSE`)
    if (withdrawal === 'true') conditions.push(`u.withdrawal_requested_at IS NOT NULL`)
    const where = conditions.join(' AND ')
    const [rows, total] = await Promise.all([
      query(`
        SELECT u.id, u.username, u.email, u.is_active, u.is_locked, u.is_approved,
               u.approved_at, u.login_fail_count, u.last_login_at, u.created_at,
               u.avatar_base64, u.is_admin, (t.tenant_type=1) AS is_erp_member, u.is_external_visible,
               t.member_type, u.withdrawal_requested_at, u.withdrawal_reason,
               t.tenant_name, t.id AS tenant_id
        FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE ${where}
        ORDER BY t.tenant_name, u.username
        LIMIT $${params.length+1} OFFSET $${params.length+2}
      `, [...params, limit, offset]),
      query(`SELECT COUNT(*) AS cnt FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE ${where}`, params),
    ])
    res.json({ users: rows.rows, total: Number(total.rows[0].cnt), page: Number(page), limit })
  } catch(e) { log.error('[admin/users]', e); res.status(500).json({ error: '서버 오류' }) }
})

// PUT /api/admin/users/:id/approve
// 승인(approve=true): is_approved=TRUE 갱신만
//   [v3 2026-04-28] 일반회원 G-PENDING 분기 제거 — 자가가입 폐지로 불필요
// 반려(approve=false): is_approved=FALSE 유지
app.put('/api/admin/users/:id/approve', adminAuth, async (req, res) => {
  const { approve } = req.body
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // 사용자 + 현재 테넌트 정보 조회
    const { rows: uInfo } = await client.query(
      `SELECT u.username, u.email, u.tenant_id AS current_tenant_id,
              t.member_type, t.tenant_type, t.tenant_name, t.tenant_id AS tenant_code
         FROM users u JOIN tenants t ON t.id = u.tenant_id
        WHERE u.id = $1`, [req.params.id]
    )
    if (!uInfo.length) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: '회원을 찾을 수 없습니다' })
    }
    const u = uInfo[0]

    const finalTenantId = u.current_tenant_id  // 기존 테넌트 유지
    const finalTenantName = u.tenant_name

    // [v3 2026-04-28] 임시 G-PENDING 테넌트 → 정식 테넌트 교체 로직 제거
    //   v2 에서 일반회원 자가가입 시 G-PENDING-* 임시 테넌트를 만들어 두었다가
    //   승인 시 G-NNN 정식 테넌트로 교체했으나, v3 에선 자가가입이 폐지됨.

    // approved_by FK 방어
    const { rows: adminCheck } = await client.query('SELECT id FROM users WHERE id=$1 LIMIT 1', [req.user.id])
    const approvedBy = adminCheck.length ? req.user.id : null

    const { rows } = await client.query(
      `UPDATE users SET is_approved=$1, is_active=$1, approved_at=$2, approved_by=$3 WHERE id=$4
       RETURNING id, is_approved, is_active, approved_at`,
      [!!approve, approve ? new Date() : null, approvedBy, req.params.id]
    )

    await client.query('COMMIT')

    // 승인 시 안내 이메일 발송
    if (approve) {
      // [v3 2026-04-28] member_type 라벨: 1=ERP / 2=파트너 / 9=1회성
      const memberLabel = u.member_type === 1 ? 'ERP 회원'
                        : u.member_type === 2 ? '파트너'
                        : u.member_type === 9 ? '1회성 게스트'
                        : '회원'
      try {
        await sendMail({
          to: u.email,
          subject: '[assetTalk] 가입 승인 완료 안내',
          html: ML.shell({
            subject: '가입 승인 완료 안내',
            accent:  'success',
            preheader: `${u.username}님의 ${finalTenantName} 가입이 승인되었습니다.`,
            body:
              ML.badge('가입 승인') +
              ML.title('가입 승인이 완료되었습니다') +
              ML.intro(`안녕하세요, <strong style="color:#0f172a;">${u.username}</strong>님 <span style="color:#64748b;">(${memberLabel})</span>.<br><strong style="color:#0f172a;">${finalTenantName}</strong> 소속으로 assetTalk 가입이 승인되었습니다.`) +
              ML.callout('✓ 이제 assetTalk의 모든 기능을 이용하실 수 있습니다.', 'success') +
              ML.button('로그인하기 →', ML.loginUrl()),
          }),
        })
      } catch (mailErr) {
        log.error('[approve:mail]', mailErr.message)
      }
    }

    res.json({ ...rows[0], tenantName: finalTenantName })
  } catch(e) {
    await client.query('ROLLBACK')
    log.error('[approve]', e)
    res.status(500).json({ error: '서버 오류' })
  } finally { client.release() }
})

// PUT /api/admin/users/:id/clear-fail — 오류횟수만 초기화 (잠금 해제 없이)
app.put('/api/admin/users/:id/clear-fail', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE users SET login_fail_count=0 WHERE id=$1
       RETURNING id, login_fail_count`,
      [req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: '사용자 없음' })
    log.info(`[admin] 오류횟수 초기화 userId=${req.params.id}`)
    res.json({ ok: true, login_fail_count: 0 })
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// PUT /api/admin/users/:id/unlock
app.put('/api/admin/users/:id/unlock', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE users SET is_locked=FALSE, login_fail_count=0 WHERE id=$1 RETURNING id, is_locked`, [req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: '회원을 찾을 수 없습니다' })
    res.json(rows[0])
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// PUT /api/admin/users/:id/reset-pw
app.put('/api/admin/users/:id/reset-pw', adminAuth, async (req, res) => {
  const { newPassword } = req.body
  if (!newPassword || newPassword.length < 8) return res.status(400).json({ error: '8자 이상 비밀번호를 입력하세요' })
  try {
    const hashed = await require('bcryptjs').hash(newPassword, 10)
    await query(`UPDATE users SET password=$1, login_fail_count=0, is_locked=FALSE WHERE id=$2`, [hashed, req.params.id])
    res.json({ message: '비밀번호가 초기화되었습니다' })
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})


// PUT /api/admin/users/:id/external-visible  ← 하위호환 별칭 (/visible 와 동일)
app.put('/api/admin/users/:id/external-visible', adminAuth, async (req, res) => {
  const is_external_visible = req.body.visible !== undefined ? req.body.visible !== false : req.body.is_external_visible
  if (typeof is_external_visible !== 'boolean')
    return res.status(400).json({ error: 'is_external_visible (boolean) 필요' })
  try {
    const { rows } = await query(
      `UPDATE users SET is_external_visible=$1 WHERE id=$2
       RETURNING id, username, is_external_visible`,
      [is_external_visible, req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: '사용자 없음' })
    res.json(rows[0])
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/admin/stats
app.get('/api/admin/stats', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT t.id, t.tenant_name, t.tenant_id, t.is_active,
        COUNT(DISTINCT u.id) AS total_users,
        COUNT(DISTINCT CASE WHEN u.is_locked=TRUE    THEN u.id END) AS locked_users,
        COUNT(DISTINCT CASE WHEN u.is_active=FALSE   THEN u.id END) AS inactive_users,
        COUNT(DISTINCT CASE WHEN u.is_approved=FALSE THEN u.id END) AS pending_users,
        COUNT(DISTINCT r.id) AS total_rooms,
        COUNT(DISTINCT CASE WHEN r.type='direct' THEN r.id END) AS direct_rooms,
        COUNT(DISTINCT CASE WHEN r.type='group'  THEN r.id END) AS group_rooms,
        COUNT(DISTINCT m.id) AS total_messages,
        COUNT(DISTINCT CASE WHEN m.created_at > NOW()-INTERVAL '7d'  THEN m.id END) AS messages_7d,
        COUNT(DISTINCT CASE WHEN m.created_at > NOW()-INTERVAL '30d' THEN m.id END) AS messages_30d,
        MAX(u.last_login_at) AS last_login,
        COUNT(DISTINCT CASE WHEN u.last_login_at > NOW()-INTERVAL '7d' THEN u.id END) AS active_users_7d
      FROM tenants t
      LEFT JOIN users u    ON u.tenant_id = t.id
      LEFT JOIN rooms r    ON r.tenant_id = t.id
      LEFT JOIN messages m ON m.room_id = r.id
      GROUP BY t.id, t.tenant_name, t.tenant_id, t.is_active
      ORDER BY t.tenant_name
    `)
    res.json(rows)
  } catch(e) { log.error('[admin/stats]', e); res.status(500).json({ error: '서버 오류' }) }
})

// ══════════════════════════════════════════════════════════════
//  쪽지 API
// ══════════════════════════════════════════════════════════════

const noteFields = `
  n.id, n.subject, n.content, n.is_read AS "isRead",
  n.is_starred AS "isStarred", n.created_at AS "createdAt",
  n.attachments, n.batch_id AS "batchId", n.read_at AS "readAt",
  s.id AS "senderId", s.username AS "senderName", s.avatar_base64 AS "senderAvatar",
  s.tenant_id AS "senderTenantId",
  r.id AS "receiverId", r.username AS "receiverName", r.avatar_base64 AS "receiverAvatar",
  r.tenant_id AS "receiverTenantId"
  FROM notes n
  JOIN users s ON s.id = n.sender_id
  JOIN users r ON r.id = n.receiver_id
`

// POST /api/notes  — 단건 또는 다중 수신자(receiverIds 배열)
app.post('/api/notes', auth, async (req, res) => {
  const { receiverId, receiverIds, subject = '', content, attachments = [] } = req.body
  // 단건/다중 통합
  const targets = receiverIds?.length ? receiverIds : (receiverId ? [receiverId] : [])
  if (!targets.length || !content?.trim())
    return res.status(400).json({ error: '받는 사람과 내용을 입력하세요' })

  try {
    // 다중 수신자이면 공통 batch_id 발급
    const batchId = targets.length > 1
      ? (await query('SELECT gen_random_uuid() AS id')).rows[0].id
      : null

    const inserted = []
    let blockedNoteCount = 0  // [수정] 정책 차단된 수신자 수 집계
    // 발신자 member_type 1회 조회
    const { rows: senderTypeRows } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [req.user.id]
    )
    const senderMType = Number(senderTypeRows[0]?.member_type ?? 1)

    for (const rid of targets) {
      // [NEW 2026-06-24] 개인 차단 검사 — 양방향 차단 관계면 쪽지 발송 안 함
      const { rows: blkRows } = await query(
        `SELECT 1 FROM user_blocks
          WHERE (blocker_id=$1 AND blocked_id=$2)
             OR (blocker_id=$2 AND blocked_id=$1)
          LIMIT 1`,
        [req.user.id, rid]
      )
      if (blkRows.length) { blockedNoteCount++; continue }  // 차단된 상대 → 제외
      // DB 접근 정책 체크 (쪽지)
      const { rows: rTypeRows } = await query(
        `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
        [rid]
      )
      const receiverMType = Number(rTypeRows[0]?.member_type ?? 1)
      const notePolicy = getPolicy(senderMType, receiverMType)
      if (!notePolicy.allow_note) { blockedNoteCount++; continue }  // [수정] 차단 수 집계

      const { rows } = await query(
        `INSERT INTO notes (sender_id, receiver_id, subject, content, attachments, batch_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, created_at`,
        [req.user.id, rid, subject.trim(), content.trim(), JSON.stringify(attachments), batchId]
      )
      inserted.push({ id: rows[0].id, receiverId: rid })
    }

    // 수신자별 WS 알림
    for (const { id: noteId, receiverId: rid } of inserted) {
      const unread = await query(
        `SELECT COUNT(*) AS cnt FROM notes WHERE receiver_id=$1 AND is_read=FALSE AND deleted_receiver=FALSE AND sender_id != receiver_id`,
        [rid]
      )
      let sent = false
      wss.clients.forEach(c => {
        if (c.readyState !== WebSocket.OPEN) return
        const sess = sessions.get(c)
        if (sess?.userId === rid) {
          c.send(JSON.stringify({ type:'note_received', noteId, senderName:req.user.username, unreadCount:Number(unread.rows[0].cnt) }))
          sent = true
        }
      })
      if (!sent) {
        sendPush(rid, {
          title: `쪽지 도착 — ${req.user.username}`,
          body:  '새 쪽지가 도착했습니다.',
          tag: 'note', url: '/chat',
        }).catch(() => {})
      }
    }

    // [수정] sent/blocked 를 명확히 구분해 응답
    // 이전 코드: targets.length(요청 전체)를 전송 수로 표시 → 실제 발송 수보다 크게 보일 수 있었음
    res.json({
      ids: inserted.map(i => i.id),
      batchId,
      sent: inserted.length,
      blocked: blockedNoteCount,
      message: blockedNoteCount > 0
        ? `${inserted.length}명에게 쪽지를 보냈습니다 (${blockedNoteCount}명은 정책으로 차단됨)`
        : `${inserted.length}명에게 쪽지를 보냈습니다`,
    })
  } catch(e) { log.error('[notes send]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/notes/unread-count
app.get('/api/notes/unread-count', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT COUNT(*) AS cnt FROM notes WHERE receiver_id=$1 AND is_read=FALSE AND deleted_receiver=FALSE AND sender_id != receiver_id`, [req.user.id]
    )
    res.json({ count: Number(rows[0].cnt) })
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/notes/inbox
app.get('/api/notes/inbox', auth, async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1), limit = 30
  try {
    const { rows } = await query(
      `SELECT ${noteFields} WHERE n.receiver_id=$1 AND n.deleted_receiver=FALSE ORDER BY n.created_at DESC LIMIT $2 OFFSET $3`,
      [req.user.id, limit, (page-1)*limit]
    )
    res.json(rows)
  } catch(e) { log.error('[notes inbox]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/notes/sent — batch_id 그룹핑 (다중 수신자는 하나로 묶어 반환)
app.get('/api/notes/sent', auth, async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1), limit = 30
  try {
    // 배치 그룹핑: batch_id가 같으면 대표 1건 + 수신자 배열
    const { rows } = await query(`
      WITH ranked AS (
        SELECT n.*,
          s.username AS "senderName", s.avatar_base64 AS "senderAvatar", s.tenant_id AS "senderTenantId",
          r.id AS "receiverId2", r.username AS "receiverName2", r.avatar_base64 AS "receiverAvatar2",
          r.tenant_id AS "receiverTenantId2",
          ROW_NUMBER() OVER (
            PARTITION BY COALESCE(n.batch_id::text, n.id::text)
            ORDER BY n.created_at DESC
          ) AS rn
        FROM notes n
        JOIN users s ON s.id = n.sender_id
        JOIN users r ON r.id = n.receiver_id
        WHERE n.sender_id = $1 AND n.deleted_sender = FALSE
      ),
      batch_recipients AS (
        SELECT
          COALESCE(n.batch_id::text, n.id::text) AS group_key,
          JSON_AGG(JSON_BUILD_OBJECT(
            'id',        r.id,
            'username',  r.username,
            'name',      r.username,
            'avatarUrl', r.avatar_base64,
            'readAt',    n.read_at,
            'isRead',    n.is_read
          ) ORDER BY n.created_at) AS recipients
        FROM notes n
        JOIN users r ON r.id = n.receiver_id
        WHERE n.sender_id = $1 AND n.deleted_sender = FALSE
        GROUP BY group_key
      )
      SELECT
        rk.id, rk.subject, rk.content,
        rk.is_read AS "isRead", rk.is_starred AS "isStarred",
        rk.created_at AS "createdAt", rk.attachments,
        rk.batch_id AS "batchId", rk.read_at AS "readAt",
        rk.sender_id AS "senderId",
        rk."senderName", rk."senderAvatar", rk."senderTenantId",
        rk."receiverId2" AS "receiverId", rk."receiverName2" AS "receiverName",
        rk."receiverAvatar2" AS "receiverAvatar", rk."receiverTenantId2" AS "receiverTenantId",
        br.recipients
      FROM ranked rk
      JOIN batch_recipients br ON br.group_key = COALESCE(rk.batch_id::text, rk.id::text)
      WHERE rk.rn = 1
      ORDER BY rk.created_at DESC
      LIMIT $2 OFFSET $3
    `, [req.user.id, limit, (page-1)*limit])
    res.json(rows)
  } catch(e) { log.error('[notes sent]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/notes/starred
app.get('/api/notes/starred', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT ${noteFields}
       WHERE (n.receiver_id=$1 OR n.sender_id=$1) AND n.is_starred=TRUE
         AND NOT (n.receiver_id=$1 AND n.deleted_receiver=TRUE)
         AND NOT (n.sender_id=$1 AND n.deleted_sender=TRUE)
       ORDER BY n.created_at DESC`,
      [req.user.id]
    )
    res.json(rows)
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/notes/:id — [FIX 4] 순수 조회 전용 (읽음처리는 PUT /read 로 분리)
app.get('/api/notes/:id', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT ${noteFields} WHERE n.id=$1 AND (n.sender_id=$2 OR n.receiver_id=$2)`,
      [req.params.id, req.user.id]
    )
    if (!rows.length) return res.status(404).json({ error: '쪽지를 찾을 수 없습니다' })
    res.json(rows[0])
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// PUT /api/notes/bulk-read — 다중 쪽지 일괄 읽음처리
app.put('/api/notes/bulk-read', auth, async (req, res) => {
  const { ids } = req.body

  log.debug('[DEBUG bulk-read] ▶ 요청 수신')
  log.debug('[DEBUG bulk-read]   요청자 userId:', req.user.id)
  log.debug('[DEBUG bulk-read]   전달된 ids:', JSON.stringify(ids))
  log.debug('[DEBUG bulk-read]   ids 타입:', typeof ids, Array.isArray(ids))

  if (!Array.isArray(ids) || ids.length === 0) {
    log.debug('[DEBUG bulk-read] ✗ ids 유효하지 않음 → 400 반환')
    return res.status(400).json({ error: 'ids 배열이 필요합니다' })
  }

  try {
    // ids 배열의 각 항목 타입 출력
    log.debug('[DEBUG bulk-read]   ids[0] 타입:', typeof ids[0], '값:', ids[0])

    // UPDATE 전: 해당 쪽지 현재 상태 조회
    const { rows: beforeRows } = await query(
      `SELECT id, is_read, receiver_id, deleted_receiver FROM notes WHERE id = ANY($1::uuid[])`,
      [ids]
    )
    log.debug('[DEBUG bulk-read]   UPDATE 전 조회된 쪽지 수:', beforeRows.length)
    beforeRows.forEach(r => {
      log.debug(`[DEBUG bulk-read]     id=${r.id} is_read=${r.is_read} receiver=${r.receiver_id} deleted=${r.deleted_receiver}`)
      log.debug(`[DEBUG bulk-read]     receiver===요청자? ${String(r.receiver_id) === String(req.user.id)}`)
    })

    const { rows } = await query(
      `UPDATE notes
         SET is_read=TRUE, read_at=NOW()
       WHERE id = ANY($1::uuid[])
         AND receiver_id=$2
         AND is_read=FALSE
         AND deleted_receiver=FALSE
       RETURNING id, sender_id`,
      [ids, req.user.id]
    )
    const updatedCount = rows.length
    log.debug('[DEBUG bulk-read]   UPDATE 완료 — 실제 변경된 행 수:', updatedCount)

    if (updatedCount === 0) {
      log.debug('[DEBUG bulk-read] ⚠ 0건 업데이트 — 원인 분석:')
      log.debug('[DEBUG bulk-read]   receiver_id 불일치 또는 이미 읽음 또는 deleted_receiver=TRUE')
    }

    for (const { id: noteId, sender_id: senderId } of rows) {
      wss.clients.forEach(c => {
        if (c.readyState !== WebSocket.OPEN) return
        const sess = sessions.get(c)
        if (sess?.userId === senderId) {
          c.send(JSON.stringify({ type: 'note_read', noteId, readerId: req.user.id, readAt: new Date().toISOString() }))
        }
      })
    }

    const { rows: ucRows } = await query(
      `SELECT COUNT(*) AS cnt FROM notes WHERE receiver_id=$1 AND is_read=FALSE AND deleted_receiver=FALSE`,
      [req.user.id]
    )
    const unreadCount = Number(ucRows[0].cnt)
    log.debug('[DEBUG bulk-read]   현재 미읽음 수:', unreadCount)
    log.debug('[DEBUG bulk-read] ✓ 완료 응답 전송')

    res.json({ message: `${updatedCount}개 읽음 처리 완료`, updatedCount, unreadCount })
  } catch(e) {
    log.error('[DEBUG bulk-read] ✗ 예외 발생:', e.message)
    log.error('[DEBUG bulk-read]   스택:', e.stack)
    res.status(500).json({ error: '서버 오류' })
  }
})


// PUT /api/notes/:id/read — 단건 읽음처리
app.put('/api/notes/:id/read', auth, async (req, res) => {
  log.debug('[DEBUG single-read] ▶ 요청 수신')
  log.debug('[DEBUG single-read]   noteId:', req.params.id, '  userId:', req.user.id)
  try {
    // 업데이트 전 현재 상태 확인
    const { rows: before } = await query(
      `SELECT id, is_read, receiver_id, deleted_receiver FROM notes WHERE id=$1`,
      [req.params.id]
    )
    log.debug('[DEBUG single-read]   현재 쪽지 상태:', before[0] || '없음')
    if (before[0]) {
      log.debug(`[DEBUG single-read]   receiver===요청자? ${String(before[0].receiver_id) === String(req.user.id)}`)
      log.debug(`[DEBUG single-read]   이미 읽음? ${before[0].is_read}`)
    }

    const { rows } = await query(
      `UPDATE notes
         SET is_read=TRUE, read_at=NOW()
       WHERE id=$1 AND receiver_id=$2 AND is_read=FALSE
       RETURNING id, is_read AS "isRead", read_at AS "readAt"`,
      [req.params.id, req.user.id]
    )
    log.debug('[DEBUG single-read]   UPDATE 결과 — 변경 행 수:', rows.length)
    if (rows.length === 0) {
      log.debug('[DEBUG single-read] ⚠ 0건 — receiver 불일치 또는 이미 읽음')
    }

    if (rows.length) {
      const { rows: noteRow } = await query(`SELECT sender_id FROM notes WHERE id=$1`, [req.params.id])
      if (noteRow.length) {
        const senderId = noteRow[0].sender_id
        wss.clients.forEach(c => {
          if (c.readyState !== WebSocket.OPEN) return
          const sess = sessions.get(c)
          if (sess?.userId === senderId) {
            c.send(JSON.stringify({ type: 'note_read', noteId: req.params.id, readerId: req.user.id, readAt: new Date().toISOString() }))
          }
        })
      }
    }
    log.debug('[DEBUG single-read] ✓ 완료 updated:', rows.length > 0)
    res.json({ message: '읽음 처리 완료', updated: rows.length > 0 })
  } catch(e) {
    log.error('[DEBUG single-read] ✗ 예외:', e.message)
    res.status(500).json({ error: '서버 오류' })
  }
})

// PUT /api/notes/:id/star
app.put('/api/notes/:id/star', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE notes SET is_starred = NOT is_starred WHERE id=$1 AND (sender_id=$2 OR receiver_id=$2) RETURNING is_starred AS "isStarred"`,
      [req.params.id, req.user.id]
    )
    if (!rows.length) return res.status(404).json({ error: '쪽지를 찾을 수 없습니다' })
    res.json(rows[0])
  } catch(e) { res.status(500).json({ error: '서버 오류' }) }
})

// DELETE /api/notes/:id — 발송취소(발신자) or 삭제(수신자)
// [FIX 1-B] 배치 쪽지 전체 취소 + 수신자에게 note_cancelled WS 이벤트 전송
// ── DELETE /api/messages/:id — 내가 보낸 파일/메시지 삭제 ──
app.delete('/api/messages/:id', auth, async (req, res) => {
  const msgId = req.params.id   // [FIX] UUID 타입 — parseInt 제거
  const userId = req.user.id
  try {
    const { rows } = await query(
      `SELECT id, sender_id, file_url, room_id FROM messages WHERE id=$1`, [msgId]
    )
    if (!rows.length) return res.status(404).json({ error: '메시지를 찾을 수 없습니다' })
    if (rows[0].sender_id !== userId) return res.status(403).json({ error: '본인 메시지만 삭제할 수 있습니다' })
    const roomId = rows[0].room_id

    // 업로드 파일 삭제
    const fileUrl = rows[0].file_url
    if (fileUrl) {
      const storedName = fileUrl.replace('/talk/uploads/', '/uploads/').split('/uploads/')[1]  // [FIX]
      if (storedName) {
        const filePath = path.join(__dirname, 'uploads', storedName)
        if (fs.existsSync(filePath)) fs.unlink(filePath, () => {})
      }
    }

    // [CHANGE 2026-06-23] Hard Delete → Soft Delete (카카오톡 방식)
    // 재접속 후에도 '삭제된 메시지' 자리 유지. 실제 파일은 위에서 이미 삭제.
    await query(
      `UPDATE messages SET is_deleted=TRUE, deleted_at=NOW(), deleted_by=$2 WHERE id=$1`,
      [msgId, userId]
    )

    // ── 같은 방 모든 접속자에게 삭제 브로드캐스트 ──
    broadcast(roomId, {
      type: 'msg_deleted',
      messageId: msgId,  // [CHANGE 2026-06-23] 클라이언트 키 통일
      msgId,             // 하위호환
      roomId,
      deletedBy: userId,
    })

    res.json({ ok: true })
  } catch (e) {
    log.error('[messages/delete]', e.message)
    res.status(500).json({ error: '삭제 실패' })
  }
})

app.delete('/api/notes/:id', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT sender_id, receiver_id, batch_id FROM notes WHERE id=$1`,
      [req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: '쪽지를 찾을 수 없습니다' })
    const n = rows[0]

    if (n.sender_id === req.user.id) {
      // 발신자가 삭제 = 발송취소
      let cancelledNoteIds = []
      if (n.batch_id) {
        // 배치(다중발송) 전체 취소
        const { rows: batchRows } = await query(
          `UPDATE notes SET deleted_sender=TRUE
           WHERE batch_id=$1 AND sender_id=$2 AND is_read=FALSE
           RETURNING id, receiver_id`,
          [n.batch_id, req.user.id]
        )
        cancelledNoteIds = batchRows
        // 이미 읽은 쪽지는 취소 불가 — 발신자 삭제만
        await query(
          `UPDATE notes SET deleted_sender=TRUE
           WHERE batch_id=$1 AND sender_id=$2 AND is_read=TRUE`,
          [n.batch_id, req.user.id]
        )
      } else {
        // 단건: 미읽음만 취소 가능
        const { rows: singleRow } = await query(
          `UPDATE notes SET deleted_sender=TRUE
           WHERE id=$1 AND sender_id=$2
           RETURNING id, receiver_id, is_read`,
          [req.params.id, req.user.id]
        )
        if (singleRow.length && !singleRow[0].is_read) {
          cancelledNoteIds = singleRow
        }
      }

      // [FIX 1-C] 발송취소된 수신자에게 WS 알림 → 받은함에서 즉시 제거
      for (const { id: noteId, receiver_id: rid } of cancelledNoteIds) {
        // 수신자 받은함에서 soft-delete
        await query(
          `UPDATE notes SET deleted_receiver=TRUE WHERE id=$1`,
          [noteId]
        )
        // 수신자 WS: note_cancelled 이벤트
        wss.clients.forEach(c => {
          if (c.readyState !== WebSocket.OPEN) return
          const sess = sessions.get(c)
          if (sess?.userId === rid) {
            c.send(JSON.stringify({
              type: 'note_cancelled',
              noteId,
              senderName: req.user.username,
            }))
          }
        })
        // 수신자 미읽음 카운트 재계산 후 동기화
        const { rows: ucRows } = await query(
          `SELECT COUNT(*) AS cnt FROM notes
           WHERE receiver_id=$1 AND is_read=FALSE AND deleted_receiver=FALSE`,
          [rid]
        )
        wss.clients.forEach(c => {
          if (c.readyState !== WebSocket.OPEN) return
          const sess = sessions.get(c)
          if (sess?.userId === rid) {
            c.send(JSON.stringify({
              type: 'note_unread_sync',
              unreadCount: Number(ucRows[0].cnt),
            }))
          }
        })
      }

    } else if (n.receiver_id === req.user.id) {
      // 수신자가 삭제
      await query('UPDATE notes SET deleted_receiver=TRUE WHERE id=$1', [req.params.id])
    }

    res.json({ message: '삭제되었습니다' })
  } catch(e) { log.error('[note delete]', e); res.status(500).json({ error: '서버 오류' }) }
})

// ── Express 전역 에러 미들웨어 ──────────────────────────────
app.use((err, req, res, next) => {
  log.error(`[EXPRESS ERROR] ${req.method} ${req.url}`, err.message, err.stack)
  // multer 파일 형식/크기 오류 → 400
  if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_SIZE' ||
      (err.message && err.message.includes('파일만 가능'))) {
    return res.status(400).json({ error: err.message || '파일 형식 오류' })
  }
  res.status(500).json({ error: err.message || '서버 오류' })
})

// ── [서버 시작] video_sessions 좀비 세션 정리 (2시간 초과 active 세션 종료)
query(`
  UPDATE video_sessions
  SET status='ended', ended_at=NOW()
  WHERE status='active'
    AND started_at < NOW() - INTERVAL '2 hours'
`).then(() => log.debug('[DB] 좀비 video_sessions 정리 완료'))
  .catch(() => {})

setupSwagger(app);

// [항목8] stale video_session 주기적 정리 스케줄러
//   heartbeat를 30초마다 보내므로 10분 이상 갱신 없으면 확실히 stale
setInterval(async () => {
  try {
    const { rowCount } = await query(
      `UPDATE video_sessions SET status='ended', ended_at=NOW()
       WHERE status='active' AND started_at < NOW() - INTERVAL '10 minutes'`
    )
    if (rowCount > 0) log.debug(`[session-gc] stale 세션 ${rowCount}건 정리`)
  } catch(e) {
    log.warn('[session-gc] 오류:', e.message)
  }
}, 5 * 60 * 1000)  // 5분마다 실행

// [NEW 2026-06-26] call_channels 좀비 자동 정리 스케줄러 (heartbeat 기반)
//   원인: leave 이벤트 미수신(앱 강제종료/네트워크 끊김/브라우저 닫힘) 시 채널이
//         calling/ringing/connected 로 영원히 남아 채팅 목록에 '통화중' 좀비 표시.
//   해결: 1분마다 — (a) 오래 울린 calling/ringing → missed
//                   (b) 최근 heartbeat 있는 활성 세션이 없는 connected → ended
//   * connected 판정은 video_sessions.started_at(=마지막 heartbeat) 2분 최신성으로 — 실제
//     진행 중 통화는 30초마다 heartbeat 가 와서 안 닫히고, 끊긴 통화만 닫힌다.
setInterval(async () => {
  try {
    const r1 = await query(
      `UPDATE call_channels SET status='missed', ended_at=NOW()
       WHERE status IN ('calling','ringing')
         AND started_at < NOW() - INTERVAL '2 minutes'`
    )
    const r2 = await query(
      `UPDATE call_channels cc SET status='ended', ended_at=NOW()
       WHERE cc.status='connected'
         AND NOT EXISTS (
           SELECT 1 FROM video_sessions vs
            WHERE vs.room_id=cc.room_id AND vs.status='active'
              AND vs.started_at > NOW() - INTERVAL '2 minutes')`
    )
    const n = (r1?.rowCount || 0) + (r2?.rowCount || 0)
    if (n > 0) log.debug(`[call-gc] 좀비 call_channels 정리 — missed=${r1?.rowCount||0} ended=${r2?.rowCount||0}`)
  } catch(e) {
    log.warn('[call-gc] 오류:', e.message)
  }
}, 60 * 1000)  // 1분마다 실행

server.listen(PORT, '0.0.0.0', () => {
  log.debug(`✅ API:    http://0.0.0.0:${PORT}/api`);
  log.debug(`✅ WS:     ws://0.0.0.0:${PORT}/ws`);
  log.debug(`✅ Web:    http://0.0.0.0:${PORT}/`);
  log.debug(`✅ Health: http://0.0.0.0:${PORT}/health`);
});

// ══════════════════════════════════════════════════════════════
//  메모 API
// ══════════════════════════════════════════════════════════════

// GET  /api/memos  — 내 메모 목록
app.get('/api/memos', auth, async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT
        m.id, m.title, m.content,
        m.is_starred   AS "isStarred",
        m.is_pinned    AS "isPinned",
        m.is_locked    AS "isLocked",
        m.is_deleted   AS "isDeleted",
        m.sort_order   AS "sortOrder",
        m.created_at   AS "createdAt",
        m.updated_at   AS "updatedAt",
        COALESCE(
          json_agg(DISTINCT jsonb_build_object('id',t.id,'name',t.name,'color',t.color,'label',t.name))
            FILTER (WHERE t.id IS NOT NULL), '[]'
        ) AS tags,
        COALESCE(
          json_agg(DISTINCT jsonb_build_object('id',a.id,'fileName',a.file_name,'fileSize',a.file_size,'fileUrl',a.file_url))
            FILTER (WHERE a.id IS NOT NULL), '[]'
        ) AS attachments
      FROM memos m
      LEFT JOIN memo_tag_map mp  ON mp.memo_id = m.id
      LEFT JOIN memo_tags t      ON t.id = mp.tag_id
      LEFT JOIN memo_attachments a ON a.memo_id = m.id
      WHERE m.user_id = $1 AND m.is_deleted = FALSE
      GROUP BY m.id
      ORDER BY m.is_pinned DESC, m.updated_at DESC
    `, [req.user.id])
    res.json(rows)
  } catch (e) { log.error('[memos/list]', e); res.status(500).json({ error: '서버 오류' }) }
})

// POST /api/memos  — 새 메모 생성
app.post('/api/memos', auth, async (req, res) => {
  const { title = '제목 없음', content = '', tags = [], isStarred = false } = req.body
  try {
    const { rows } = await query(
      `INSERT INTO memos (user_id, title, content, is_starred) VALUES ($1,$2,$3,$4) RETURNING *`,
      [req.user.id, title, content, isStarred]
    )
    const memoId = rows[0].id

    // 태그 등록
    for (const t of tags) {
      const tagName = t.label || t.name || ''
      if (!tagName) continue
      const colorMap = { '업무':'amber', '개인':'green', '아이디어':'purple', '미팅':'blue' }
      const color = colorMap[tagName] || 'blue'
      const { rows: tagRows } = await query(
        `INSERT INTO memo_tags (user_id, name, color)
         VALUES ($1,$2,$3)
         ON CONFLICT (user_id, name) DO UPDATE SET color=EXCLUDED.color
         RETURNING id`,
        [req.user.id, tagName, color]
      )
      if (tagRows[0]) {
        await query(
          `INSERT INTO memo_tag_map (memo_id, tag_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
          [memoId, tagRows[0].id]
        )
      }
    }

    // 태그 포함해서 반환
    const { rows: full } = await query(`
      SELECT m.*,
        COALESCE(
          json_agg(json_build_object('id',t.id,'name',t.name,'color',t.color,'label',t.name))
            FILTER (WHERE t.id IS NOT NULL), '[]'
        ) AS tags,
        '[]'::json AS attachments
      FROM memos m
      LEFT JOIN memo_tag_map mp ON mp.memo_id = m.id
      LEFT JOIN memo_tags t     ON t.id = mp.tag_id
      WHERE m.id=$1
      GROUP BY m.id
    `, [memoId])
    res.json(full[0] || { ...rows[0], tags: [], attachments: [] })
  } catch (e) { log.error('[memos/create]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/memos/:id  — 메모 단건 조회 (첨부파일 포함)
app.get('/api/memos/:id', auth, async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT m.*,
        COALESCE(
          json_agg(DISTINCT jsonb_build_object('id',t.id,'name',t.name,'color',t.color,'label',t.name))
            FILTER (WHERE t.id IS NOT NULL), '[]'
        ) AS tags,
        COALESCE(
          json_agg(DISTINCT jsonb_build_object('id',a.id,'fileName',a.file_name,'fileSize',a.file_size,'fileUrl',a.file_url))
            FILTER (WHERE a.id IS NOT NULL), '[]'
        ) AS attachments
      FROM memos m
      LEFT JOIN memo_tag_map mp    ON mp.memo_id = m.id
      LEFT JOIN memo_tags t        ON t.id = mp.tag_id
      LEFT JOIN memo_attachments a ON a.memo_id = m.id
      WHERE m.id=$1 AND m.user_id=$2 AND m.is_deleted=FALSE
      GROUP BY m.id
    `, [req.params.id, req.user.id])
    if (!rows.length) return res.status(404).json({ error: '메모를 찾을 수 없습니다' })
    res.json(rows[0])
  } catch(e) { log.error('[memos/get]', e); res.status(500).json({ error: '서버 오류' }) }
})

// PATCH /api/memos/:id  — 메모 수정
app.patch('/api/memos/:id', auth, async (req, res) => {
  const { id } = req.params
  const { title, content, is_pinned, is_locked, isStarred, tags, attachments } = req.body
  try {
    const sets = []; const vals = []; let i = 1
    if (title      !== undefined) { sets.push(`title=$${i++}`);      vals.push(title) }
    if (content    !== undefined) { sets.push(`content=$${i++}`);    vals.push(content) }
    if (is_pinned  !== undefined) { sets.push(`is_pinned=$${i++}`);  vals.push(is_pinned) }
    if (is_locked  !== undefined) { sets.push(`is_locked=$${i++}`);  vals.push(is_locked) }
    if (isStarred  !== undefined) { sets.push(`is_starred=$${i++}`); vals.push(isStarred) }

    if (sets.length) {
      sets.push(`updated_at=NOW()`)
      vals.push(id, req.user.id)
      const { rows } = await query(
        `UPDATE memos SET ${sets.join(',')} WHERE id=$${i++} AND user_id=$${i} RETURNING *`,
        vals
      )
      if (!rows.length) return res.status(404).json({ error: '메모 없음' })
    }

    // 태그 동기화: 기존 매핑 삭제 후 재등록
    if (Array.isArray(tags)) {
      await query(`DELETE FROM memo_tag_map WHERE memo_id=$1`, [id])
      for (const t of tags) {
        const tagName = t.label || t.name || ''
        if (!tagName) continue
        // 시스템 폴더 태그 upsert (user_id + name 기준)
        const colorMap = { '업무':'amber', '개인':'green', '아이디어':'purple', '미팅':'blue' }
        const color = colorMap[tagName] || 'blue'
        const { rows: tagRows } = await query(
          `INSERT INTO memo_tags (user_id, name, color)
           VALUES ($1,$2,$3)
           ON CONFLICT (user_id, name) DO UPDATE SET color=EXCLUDED.color
           RETURNING id`,
          [req.user.id, tagName, color]
        )
        if (tagRows[0]) {
          await query(
            `INSERT INTO memo_tag_map (memo_id, tag_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
            [id, tagRows[0].id]
          )
        }
      }
    }

    // 최신 메모 + 태그 조회해서 반환
    const { rows: full } = await query(`
      SELECT m.*,
        COALESCE(
          json_agg(json_build_object('id',t.id,'name',t.name,'color',t.color,'label',t.name))
            FILTER (WHERE t.id IS NOT NULL), '[]'
        ) AS tags,
        COALESCE(
          json_agg(json_build_object('id',a.id,'file_name',a.file_name,'file_size',a.file_size,'file_url',a.file_url))
            FILTER (WHERE a.id IS NOT NULL), '[]'
        ) AS attachments
      FROM memos m
      LEFT JOIN memo_tag_map mp  ON mp.memo_id = m.id
      LEFT JOIN memo_tags t      ON t.id = mp.tag_id
      LEFT JOIN memo_attachments a ON a.memo_id = m.id
      WHERE m.id=$1 AND m.user_id=$2
      GROUP BY m.id
    `, [id, req.user.id])
    res.json(full[0] || {})
  } catch (e) { log.error('[memos/update]', e); res.status(500).json({ error: '서버 오류' }) }
})

// DELETE /api/memos/:id/attachments/:attachId  — 첨부파일 삭제
app.delete('/api/memos/:id/attachments/:attachId', auth, async (req, res) => {
  try {
    await query(
      `DELETE FROM memo_attachments WHERE id=$1 AND memo_id=$2`,
      [req.params.attachId, req.params.id]
    )
    res.json({ message: '첨부파일 삭제 완료' })
  } catch(e) { log.error('[memos/attach/delete]', e); res.status(500).json({ error: '서버 오류' }) }
})

// DELETE /api/memos/:id  — 메모 소프트 삭제
app.delete('/api/memos/:id', auth, async (req, res) => {
  try {
    await query(
      `UPDATE memos SET is_deleted=TRUE, deleted_at=NOW() WHERE id=$1 AND user_id=$2`,
      [req.params.id, req.user.id]
    )
    res.json({ message: '삭제 완료' })
  } catch (e) { log.error('[memos/delete]', e); res.status(500).json({ error: '서버 오류' }) }
})

// POST /api/memos/:id/attachments  — 첨부파일 추가
app.post('/api/memos/:id/attachments', auth, async (req, res) => {
  const { file_name, file_size, file_url } = req.body
  try {
    const { rows } = await query(
      `INSERT INTO memo_attachments (memo_id, file_name, file_size, file_url)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [req.params.id, file_name, file_size || 0, file_url]
    )
    res.json(rows[0])
  } catch (e) { log.error('[memos/attach]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET  /api/memo-tags  — 내 태그 목록
app.get('/api/memo-tags', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT * FROM memo_tags WHERE user_id=$1 ORDER BY created_at ASC`,
      [req.user.id]
    )
    res.json(rows)
  } catch (e) { res.status(500).json({ error: '서버 오류' }) }
})

// POST /api/memo-tags  — 태그 생성
app.post('/api/memo-tags', auth, async (req, res) => {
  const { name, color = 'blue' } = req.body
  if (!name?.trim()) return res.status(400).json({ error: '태그 이름 필요' })
  try {
    const { rows } = await query(
      `INSERT INTO memo_tags (user_id, name, color) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, name) DO UPDATE SET color=$3 RETURNING *`,
      [req.user.id, name.trim(), color]
    )
    res.json(rows[0])
  } catch (e) { res.status(500).json({ error: '서버 오류' }) }
})


// ════════════════════════════════════════════════════════════
//  메모 폴더 API (memo_tags 테이블 재활용 — color = colorId 팔레트)
//  localStorage 방식에서 서버 DB 방식으로 전환
//  기본 폴더(업무/개인/아이디어/회의)는 최초 조회 시 자동 생성
// ════════════════════════════════════════════════════════════

const DEFAULT_FOLDERS = [
  { name: '업무',     colorId: 'yellow', sortOrder: 1 },
  { name: '개인',     colorId: 'blue',   sortOrder: 2 },
  { name: '아이디어', colorId: 'purple', sortOrder: 3 },
  { name: '회의',     colorId: 'teal',   sortOrder: 4 },
]

// GET /api/memo-folders — 내 폴더 목록 (없으면 기본 폴더 자동 생성)
app.get('/api/memo-folders', auth, async (req, res) => {
  try {
    let { rows } = await query(
      `SELECT id, name, color AS "colorId", sort_order AS "sortOrder", created_at AS "createdAt"
       FROM memo_tags WHERE user_id=$1 ORDER BY sort_order ASC, created_at ASC`,
      [req.user.id]
    )

    // 최초 접근 시 기본 폴더 자동 생성
    if (rows.length === 0) {
      for (const f of DEFAULT_FOLDERS) {
        await query(
          `INSERT INTO memo_tags (user_id, name, color, sort_order)
           VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, name) DO NOTHING`,
          [req.user.id, f.name, f.colorId, f.sortOrder]
        )
      }
      const { rows: fresh } = await query(
        `SELECT id, name, color AS "colorId", sort_order AS "sortOrder", created_at AS "createdAt"
         FROM memo_tags WHERE user_id=$1 ORDER BY sort_order ASC, created_at ASC`,
        [req.user.id]
      )
      rows = fresh
    }

    // label 필드 추가 (클라이언트 호환성)
    res.json(rows.map(r => ({ ...r, label: r.name })))
  } catch(e) { log.error('[memo-folders/list]', e); res.status(500).json({ error: '서버 오류' }) }
})

// POST /api/memo-folders — 폴더 생성
app.post('/api/memo-folders', auth, async (req, res) => {
  const { name, colorId = 'blue' } = req.body
  if (!name?.trim()) return res.status(400).json({ error: '폴더 이름을 입력하세요' })
  try {
    // sort_order = 현재 최대값 + 1
    const { rows: maxRows } = await query(
      `SELECT COALESCE(MAX(sort_order), 0) AS m FROM memo_tags WHERE user_id=$1`,
      [req.user.id]
    )
    const sortOrder = Number(maxRows[0].m) + 1
    const { rows } = await query(
      `INSERT INTO memo_tags (user_id, name, color, sort_order)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, name) DO UPDATE SET color=$3
       RETURNING id, name, color AS "colorId", sort_order AS "sortOrder"`,
      [req.user.id, name.trim(), colorId, sortOrder]
    )
    res.json({ ...rows[0], label: rows[0].name })
  } catch(e) { log.error('[memo-folders/create]', e); res.status(500).json({ error: '서버 오류' }) }
})

// PUT /api/memo-folders/:id — 폴더 수정 (이름/색상)
app.put('/api/memo-folders/:id', auth, async (req, res) => {
  const { name, colorId } = req.body
  try {
    const sets = []; const vals = []; let i = 1
    if (name    !== undefined) { sets.push(`name=$${i++}`);  vals.push(name.trim()) }
    if (colorId !== undefined) { sets.push(`color=$${i++}`); vals.push(colorId) }
    if (!sets.length) return res.status(400).json({ error: '변경할 내용이 없습니다' })
    vals.push(req.params.id, req.user.id)
    const { rows } = await query(
      `UPDATE memo_tags SET ${sets.join(',')}
       WHERE id=$${i++} AND user_id=$${i}
       RETURNING id, name, color AS "colorId", sort_order AS "sortOrder"`,
      vals
    )
    if (!rows.length) return res.status(404).json({ error: '폴더를 찾을 수 없습니다' })
    res.json({ ...rows[0], label: rows[0].name })
  } catch(e) { log.error('[memo-folders/update]', e); res.status(500).json({ error: '서버 오류' }) }
})

// DELETE /api/memo-folders/:id — 폴더 삭제 (메모는 유지, 태그 매핑만 삭제)
app.delete('/api/memo-folders/:id', auth, async (req, res) => {
  try {
    // memo_tag_map은 CASCADE로 자동 삭제됨
    await query(
      `DELETE FROM memo_tags WHERE id=$1 AND user_id=$2`,
      [req.params.id, req.user.id]
    )
    res.json({ message: '폴더 삭제 완료' })
  } catch(e) { log.error('[memo-folders/delete]', e); res.status(500).json({ error: '서버 오류' }) }
})

// ── 접근 정책 인메모리 캐시 ─────────────────────────────────────
let _policyCache = null
// 캐시 로드 완료 여부 — null 상태(로드 전)와 빈 Map(정책 없음)을 구분하기 위해 사용
// false: 아직 로드 중 → 안전을 위해 전체 deny
// true : 로드 완료   → 캐시 기반으로 판단
let _policyCacheReady = false

async function loadPolicyCache() {
  try {
    const { rows } = await query('SELECT * FROM group_access_policies')
    _policyCache = new Map(rows.map(r => [`${r.from_type}:${r.to_type}`, r]))
    _policyCacheReady = true
    log.debug(`[policy] 캐시 로드 완료 (${rows.length}건)`)
  } catch (e) {
    log.error('[policy] 캐시 로드 실패 (테이블 없음 또는 DB 오류):', e.message)
    _policyCache = new Map()
    _policyCacheReady = true
  }
}
// 서버 기동 시 로드
loadPolicyCache()

function getPolicy(fromType, toType) {
  // [수정] 캐시 로드 전(서버 기동 직후 또는 DB 장애)에는 전체 deny
  // 이전 코드는 null 시 전체 allow 로 fallback → 정책 무력화 위험이 있었음
  if (!_policyCacheReady || !_policyCache) {
    return { allow_direct: false, allow_group: false, allow_note: false, allow_record: false }
  }
  const key = `${fromType}:${toType}`
  return _policyCache.get(key) || { allow_direct: false, allow_group: false, allow_note: false, allow_record: false }
}

// 두 유저 간 member_type 조회 헬퍼
async function getMemberTypes(userIdA, userIdB) {
  const { rows } = await query(
    `SELECT u.id, t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id
     WHERE u.id = ANY($1::uuid[])`,
    [[userIdA, userIdB]]
  )
  const map = {}
  rows.forEach(r => { map[r.id] = Number(r.member_type) })
  return { fromType: map[userIdA] ?? 1, toType: map[userIdB] ?? 1 }
}


// ── [관리자] 접근 정책 전체 조회 ───────────────────────────────
app.get('/api/admin/access-policies', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      'SELECT * FROM group_access_policies ORDER BY from_type, to_type'
    )
    res.json(rows)
  } catch (e) {
    log.error('[access-policies]', e)
    res.status(500).json({ error: '서버 오류: ' + e.message })
  }
})

// ── [관리자] 접근 정책 일괄 저장 ───────────────────────────────
app.put('/api/admin/access-policies', adminAuth, async (req, res) => {
  const { policies } = req.body
  if (!Array.isArray(policies) || !policies.length)
    return res.status(400).json({ error: '정책 데이터 필요' })
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // [FIX] updated_by FK(users.id) 위반 방지
    // 관리자 토큰의 id가 users 테이블에 실제로 존재하는지 확인 후 없으면 NULL 처리
    const { rows: adminCheck } = await client.query(
      'SELECT id FROM users WHERE id=$1 LIMIT 1', [req.user?.id]
    )
    const updatedBy = adminCheck.length ? req.user.id : null
    for (const p of policies) {
      await client.query(
        `INSERT INTO group_access_policies
           (from_type, to_type, allow_direct, allow_group, allow_note, allow_record, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
         ON CONFLICT (from_type, to_type) DO UPDATE
           SET allow_direct=$3, allow_group=$4, allow_note=$5, allow_record=$6,
               updated_by=$7, updated_at=NOW()`,
        [p.from_type, p.to_type, p.allow_direct, p.allow_group, p.allow_note,
         p.allow_record ?? false, updatedBy]
      )
    }
    await client.query('COMMIT')

    // [v3 2026-04-28] 정책 변경 → 모든 클라이언트에 권한 매트릭스 갱신 푸시
    //   클라이언트가 다시 로그인하지 않아도 즉시 새 정책 반영
    setImmediate(async () => {
      try {
        await loadPolicyCache()  // 캐시 갱신
        // 모든 활성 WebSocket 클라이언트에 갱신된 권한 매트릭스 발송
        wss.clients.forEach(c => {
          if (c.readyState === WebSocket.OPEN && c._userMemberType !== undefined) {
            try {
              const newPerms = getPermissions(c._userMemberType)
              c.send(JSON.stringify({
                type: 'permissions_updated',
                permissions: newPerms,
              }))
            } catch (e) {
              log.warn('[policy] broadcast 실패 (단일 클라이언트):', e.message)
            }
          }
        })
        log.info('[policy] permissions_updated broadcast 완료')
      } catch (e) {
        log.error('[policy] broadcast 실패:', e.message)
      }
    })

    // [FIX ③] 정책 변경 즉시 — 영향받는 기존 채팅방에 시스템 메시지 삽입
    // 저장된 정책 중 차단(allow_direct=FALSE)이 새로 생긴 쌍을 찾아 처리
    const deniedPairs = policies.filter(p => !p.allow_direct)
    if (deniedPairs.length > 0) {
      // 비동기로 처리 (응답에 영향 없도록)
      setImmediate(async () => {
        try {
          await loadPolicyCache()
          for (const p of deniedPairs) {
            // 해당 그룹 쌍 간의 기존 direct 방 조회
            const { rows: affectedRooms } = await query(`
              SELECT DISTINCT r.id
              FROM rooms r
              JOIN room_members rm1 ON rm1.room_id = r.id
              JOIN room_members rm2 ON rm2.room_id = r.id AND rm2.user_id != rm1.user_id
              JOIN users u1 ON u1.id = rm1.user_id
              JOIN tenants t1 ON t1.id = u1.tenant_id
              JOIN users u2 ON u2.id = rm2.user_id
              JOIN tenants t2 ON t2.id = u2.tenant_id
              WHERE r.type = 'direct'
                AND r.status IS DISTINCT FROM 'closed'
                AND t1.member_type = $1
                AND t2.member_type = $2
                AND t1.id != t2.id
            `, [p.from_type, p.to_type])

            for (const room of affectedRooms) {
              try {
                // 시스템 메시지 삽입
                const { rows: msgRows } = await query(
                  `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
                   SELECT $1, u.id, '시스템', 'system',
                     '관리자 설정에 의해 이 대화방의 접근 권한이 변경되었습니다. 채팅이 제한될 수 있습니다.'
                   FROM users u JOIN tenants t ON t.id=u.tenant_id
                   WHERE t.member_type=0 LIMIT 1
                   RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                             sender_name AS "senderName", msg_type AS "type",
                             content, created_at AS "createdAt"`,
                  [room.id]
                )
                if (msgRows.length) {
                  // 해당 방 멤버들에게 WS 브로드캐스트
                  await broadcast(room.id, { type: 'message', message: msgRows[0] })
                }
              } catch (e) {
                log.warn('[policy-change] 방 시스템 메시지 실패:', room.id, e.message)
              }
            }
          }
          log.debug(`[policy] 정책 변경 시스템 메시지 처리 완료 (차단 쌍: ${deniedPairs.length}건)`)
        } catch (e) {
          log.error('[policy-change] 시스템 메시지 일괄 처리 오류:', e.message)
        }
      })
    } else {
      await loadPolicyCache()
    }

    res.json({ ok: true, count: policies.length })
  } catch (e) {
    await client.query('ROLLBACK')
    res.status(500).json({ error: '저장 실패: ' + e.message })
  } finally { client.release() }
})

// ── [관리자] 알림톡 템플릿 목록 ────────────────────────────────
app.get('/api/admin/alimtalk/templates', adminAuth, async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM alimtalk_templates ORDER BY created_at')
    res.json(rows)
  } catch (e) { res.status(500).json({ error: '서버 오류' }) }
})

// ── [관리자] 알림톡 템플릿 수정 ────────────────────────────────
app.put('/api/admin/alimtalk/templates/:id', adminAuth, async (req, res) => {
  const { id } = req.params
  const { name, content, variables, status } = req.body
  try {
    const { rows } = await query(
      `UPDATE alimtalk_templates
         SET name=$1, content=$2, variables=$3,
             status=$4, is_active=($4='active'), updated_at=NOW()
       WHERE id=$5 RETURNING *`,
      [name, content, JSON.stringify(variables||[]), status, id]
    )
    if (!rows.length) return res.status(404).json({ error: '템플릿 없음' })
    res.json(rows[0])
  } catch (e) { res.status(500).json({ error: '저장 실패' }) }
})

// ── [관리자] 알림톡 템플릿 상태 변경 ───────────────────────────
app.patch('/api/admin/alimtalk/templates/:id/status', adminAuth, async (req, res) => {
  const { id } = req.params
  const { status } = req.body
  if (!['draft','reviewing','active','paused'].includes(status))
    return res.status(400).json({ error: '유효하지 않은 상태' })
  try {
    const { rows } = await query(
      `UPDATE alimtalk_templates SET status=$1, is_active=($1='active'), updated_at=NOW()
       WHERE id=$2 RETURNING *`,
      [status, id]
    )
    res.json(rows[0])
  } catch (e) { res.status(500).json({ error: '상태 변경 실패' }) }
})

// ── [관리자] 알림톡 발송 이력 ──────────────────────────────────
app.get('/api/admin/alimtalk/logs', adminAuth, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit)||50, 200)
  try {
    const { rows } = await query(
      `SELECT nl.*, u.username, u.email, t.name AS template_name
         FROM notification_logs nl
         LEFT JOIN users u ON u.id=nl.user_id
         LEFT JOIN alimtalk_templates t ON t.id=nl.template_id
        WHERE nl.channel='inapp'
        ORDER BY nl.sent_at DESC LIMIT $1`, [limit]
    )
    const { rows: stats } = await query(
      `SELECT COUNT(*) AS total, SUM(cost) AS total_cost,
              COUNT(*) FILTER (WHERE status='success') AS success_count
         FROM notification_logs
        WHERE channel='inapp' AND sent_at>=date_trunc('month',NOW())`
    )
    res.json({ logs: rows, stats: stats[0] })
  } catch (e) { res.status(500).json({ error: '서버 오류' }) }
})

// ── [관리자] 알림톡 수동 발송 ──────────────────────────────────
// POST /api/admin/alimtalk/send
// body: { templateId, targets: 'all' | userId[], variables: {} }
app.post('/api/admin/alimtalk/send', adminAuth, async (req, res) => {
  const { templateId, targets, variables = {} } = req.body
  if (!templateId) return res.status(400).json({ error: '템플릿 ID 필요' })
  if (!targets)    return res.status(400).json({ error: '수신 대상 필요' })
  try {
    const { rows: tplRows } = await query(
      `SELECT * FROM alimtalk_templates
       WHERE id=$1 AND (is_active=TRUE OR status='active') LIMIT 1`, [templateId]
    )
    if (!tplRows.length) return res.status(404).json({ error: '활성 템플릿을 찾을 수 없습니다. 템플릿 상태를 "사용중"으로 변경해 주세요.' })
    const tpl = tplRows[0]

    let userIds = []
    if (targets === 'all') {
      const { rows } = await query(
        `SELECT u.id FROM users u JOIN tenants t ON t.id=u.tenant_id
         WHERE u.is_active=TRUE AND t.member_type != 0
           AND u.is_external_visible=TRUE`
      )
      userIds = rows.map(r => r.id)
    } else if (Array.isArray(targets) && targets.length) {
      userIds = targets
    } else {
      return res.status(400).json({ error: '수신 대상 형식 오류' })
    }

    if (!userIds.length)       return res.status(400).json({ error: '수신자가 없습니다' })
    if (userIds.length > 1000) return res.status(400).json({ error: '한 번에 최대 1,000명까지 발송 가능합니다' })

    const adminName  = req.user.username || req.user.displayName || '관리자'
    const mergedVars = { ...variables, sent_by: adminName, sent_at: new Date().toISOString() }

    // 응답 먼저 반환 후 백그라운드 발송
    res.json({ ok: true, total: userIds.length, message: `${userIds.length}명에게 발송을 시작합니다.` })

    setImmediate(async () => {
      let success = 0
      for (const userId of userIds) {
        try { await sendAlimtalk(userId, tpl.event_type, mergedVars); success++ }
        catch (e) { log.warn(`[alimtalk/send] userId:${userId} 실패 — ${e.message}`) }
        if (success % 100 === 0) await new Promise(r => setTimeout(r, 10))
      }
      log.info(`[alimtalk/send] 완료 — 성공:${success}/${userIds.length}`)
    })
  } catch (e) {
    log.error('[alimtalk/send]', e)
    res.status(500).json({ error: '서버 오류: ' + e.message })
  }
})

// ── [관리자] 예약 발송 등록 ─────────────────────────────────────
// POST /api/admin/alimtalk/schedule
app.post('/api/admin/alimtalk/schedule', adminAuth, async (req, res) => {
  const { templateId, targets, variables = {}, scheduledAt } = req.body
  if (!templateId)  return res.status(400).json({ error: '템플릿 ID 필요' })
  if (!scheduledAt) return res.status(400).json({ error: '예약 시각 필요' })
  const schedAt = new Date(scheduledAt)
  if (isNaN(schedAt) || schedAt <= new Date())
    return res.status(400).json({ error: '예약 시각은 현재 시각 이후여야 합니다' })
  try {
    const { rows: tplRows } = await query(
      `SELECT id FROM alimtalk_templates
       WHERE id=$1 AND (is_active=TRUE OR status='active') LIMIT 1`, [templateId]
    )
    if (!tplRows.length) return res.status(404).json({ error: '활성 템플릿을 찾을 수 없습니다. 템플릿 상태를 "사용중"으로 변경해 주세요.' })

    const { rows: adminCheck } = await query('SELECT id FROM users WHERE id=$1 LIMIT 1', [req.user.id])
    const createdBy = adminCheck.length ? req.user.id : null

    const { rows } = await query(
      `INSERT INTO alimtalk_schedules
         (template_id, targets, variables, scheduled_at, created_by)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [templateId, JSON.stringify(targets || 'all'), JSON.stringify(variables), schedAt, createdBy]
    )
    log.info(`[alimtalk/schedule] 예약 등록 — id:${rows[0].id} at:${schedAt.toISOString()}`)
    res.json({ ok: true, schedule: rows[0] })
  } catch (e) {
    log.error('[alimtalk/schedule]', e)
    res.status(500).json({ error: '서버 오류: ' + e.message })
  }
})

// GET /api/admin/alimtalk/schedules — 예약 목록
app.get('/api/admin/alimtalk/schedules', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT s.*, t.name AS template_name, t.event_type
       FROM alimtalk_schedules s
       LEFT JOIN alimtalk_templates t ON t.id=s.template_id
       ORDER BY s.scheduled_at DESC LIMIT 50`
    )
    res.json(rows)
  } catch (e) { res.status(500).json({ error: '서버 오류' }) }
})

// DELETE /api/admin/alimtalk/schedules/:id — 예약 취소
app.delete('/api/admin/alimtalk/schedules/:id', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      `UPDATE alimtalk_schedules SET status='cancelled'
       WHERE id=$1 AND status='pending' RETURNING id`,
      [req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: '취소할 수 없는 예약입니다' })
    res.json({ ok: true })
  } catch (e) { res.status(500).json({ error: '서버 오류' }) }
})
// ── [관리자] 알림봇 프로필 조회 ─────────────────────────────────
app.get('/api/admin/alimtalk/bot-profile', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT u.id, u.username, u.email, u.avatar_base64, u.created_at
       FROM users u JOIN tenants t ON t.id=u.tenant_id
       WHERE t.tenant_id='SYSTEM' AND u.email='alimtalk@system.talk' LIMIT 1`
    )
    if (!rows.length) return res.json({ exists: false })
    res.json({ exists: true, profile: rows[0] })
  } catch (e) { log.error('[bot-profile/get]', e); res.status(500).json({ error: '서버 오류' }) }
})

// ── [관리자] 알림봇 프로필 수정 ─────────────────────────────────
// body: { username, avatar_base64 }
app.put('/api/admin/alimtalk/bot-profile', adminAuth, async (req, res) => {
  const { username, avatar_base64 } = req.body
  if (!username?.trim()) return res.status(400).json({ error: '이름은 필수입니다' })
  try {
    const { rows } = await query(
      `UPDATE users SET username=$1, avatar_base64=$2, updated_at=NOW()
       WHERE email='alimtalk@system.talk'
       RETURNING id, username, email, avatar_base64`,
      [username.trim(), avatar_base64 || null]
    )
    if (!rows.length) return res.status(404).json({ error: '알림봇 계정이 없습니다. 서버를 재시작해 봇을 생성하세요.' })
    // 봇 ID 캐시 초기화 (이름 변경 반영)
    _alimtalkBotId = rows[0].id
    res.json({ ok: true, profile: rows[0] })
  } catch (e) { log.error('[bot-profile/put]', e); res.status(500).json({ error: '서버 오류' }) }
})



// ── 알림톡 봇 계정 ───────────────────────────────────────────
// 서버 시작 시 SYSTEM 테넌트에 알림봇 계정 자동 생성/조회
let _alimtalkBotId = null

async function getAlimtalkBotId() {
  if (_alimtalkBotId) return _alimtalkBotId
  try {
    const { rows } = await query(
      `SELECT u.id FROM users u
       JOIN tenants t ON t.id=u.tenant_id
       WHERE t.tenant_id='SYSTEM' AND u.email='alimtalk@system.talk' LIMIT 1`
    )
    if (rows.length) { _alimtalkBotId = rows[0].id; return _alimtalkBotId }

    const { rows: sys } = await query(
      "SELECT id FROM tenants WHERE tenant_id='SYSTEM' LIMIT 1"
    )
    if (!sys.length) { log.warn('[alimtalk-bot] SYSTEM 테넌트 없음'); return null }

    // 파란 벨 아이콘 SVG 아바타
    const botAvatar = 'data:image/svg+xml;base64,' + Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="50" fill="#2563eb"/>
        <path d="M50 20a22 22 0 0 1 22 22c0 18-6 24-6 24H34s-6-6-6-24a22 22 0 0 1 22-22z"
          fill="none" stroke="white" stroke-width="4.5" stroke-linecap="round"/>
        <circle cx="50" cy="78" r="4.5" fill="white"/>
        <line x1="44" y1="18" x2="44" y2="14" stroke="white" stroke-width="3.5" stroke-linecap="round"/>
        <line x1="56" y1="18" x2="56" y2="14" stroke="white" stroke-width="3.5" stroke-linecap="round"/>
      </svg>`
    ).toString('base64')

    const botPw  = await bcrypt.hash('AlimtalkBot#2026!', 10)
    const { rows: nb } = await query(
      `INSERT INTO users
         (tenant_id, username, email, password, is_active, is_approved,
          is_external_visible, is_primary, avatar_base64)
       VALUES ($1,'에셋톡 알림','alimtalk@system.talk',$2,
               TRUE,TRUE,FALSE,FALSE,$3)
       ON CONFLICT (email) DO UPDATE SET avatar_base64=$3
       RETURNING id`,
      [sys[0].id, botPw, botAvatar]
    )
    _alimtalkBotId = nb[0].id
    log.info(`[alimtalk-bot] 봇 계정 준비 id:${_alimtalkBotId}`)
    return _alimtalkBotId
  } catch (e) { log.error('[alimtalk-bot]', e.message); return null }
}
// 서버 시작 3초 후 봇 계정 준비
setTimeout(getAlimtalkBotId, 3000)

// ── 알림톡 발송 — 봇 계정이 1:1 채팅으로 직접 발송 ──────────────
// 수락/요청 없이 즉시 활성 방 생성 → 채팅 목록에 일반 메시지로 표시
async function sendAlimtalk(userId, eventType, variables = {}) {
  try {
    // 1) 템플릿 조회 + 변수 치환
    const { rows: tplRows } = await query(
      `SELECT * FROM alimtalk_templates
       WHERE event_type=$1 AND (is_active=TRUE OR status='active') LIMIT 1`,
      [eventType]
    )
    if (!tplRows.length) {
      log.debug(`[alimtalk] 활성 템플릿 없음: ${eventType}`)
      return
    }
    const tpl = tplRows[0]
    // 변수 치환 — #{변수명} → 실제값 대입
    let content = tpl.content
    for (const [k, v] of Object.entries(variables))
      content = content.replace(new RegExp(`#\\{${k}\\}`, 'g'), String(v ?? ''))
    // 치환 후 남은 미입력 변수 제거
    content = content.replace(/#\{\w+\}/g, '')

    // 2) 봇 계정 ID 조회
    const botId = await getAlimtalkBotId()
    if (!botId) {
      log.warn('[alimtalk] 봇 계정 없음 — 발송 건너뜀')
      return
    }

    // 3) 봇 ↔ 대상 유저 기존 방 조회
    const { rows: existRoom } = await query(
      `SELECT r.id FROM rooms r
       JOIN room_members rma ON rma.room_id=r.id AND rma.user_id=$1
       JOIN room_members rmb ON rmb.room_id=r.id AND rmb.user_id=$2
       WHERE r.type='direct' LIMIT 1`,
      [botId, userId]
    )

    let roomId
    const isNewRoom = !existRoom.length
    if (existRoom.length) {
      roomId = existRoom[0].id
      // 닫힌 방이면 재활성화
      await query(
        `UPDATE rooms SET status=NULL, created_by=NULL WHERE id=$1 AND status IS NOT NULL`,
        [roomId]
      ).catch(() => {})
    } else {
      // 신규 방 생성 — status=NULL(즉시 활성), created_by=NULL(수락 불필요)
      const { rows: nr } = await query(
        `INSERT INTO rooms (type, scope, name, status, created_by)
         VALUES ('direct','global','에셋톡 알림',NULL,NULL) RETURNING id`
      )
      roomId = nr[0].id
      await query(
        `INSERT INTO room_members (room_id, user_id) VALUES ($1,$2),($1,$3)
         ON CONFLICT DO NOTHING`,
        [roomId, botId, userId]
      )
    }

    // 4) 메시지 본문 구성 — 변수 치환된 content 그대로 사용
    // #{link_label} + #{link_url} 둘 다 있으면 하단에 링크 마커 추가
    const _linkLabel = variables.link_label?.trim() || ''
    const _linkUrl   = variables.link_url?.trim()   || ''
    const linkMarker = (_linkLabel && _linkUrl) ? `\n[LINK:${_linkUrl}|${_linkLabel}]` : ''
    const msgContent = content.trim() + linkMarker

    // 5) 봇 정보 조회
    const { rows: botInfo } = await query(
      `SELECT username, avatar_base64 FROM users WHERE id=$1 LIMIT 1`, [botId]
    )
    const botName = botInfo[0]?.username || '에셋톡 알림'

    // 6) messages INSERT (sender_avatar 컬럼 유무 폴백 처리)
    let msg
    try {
      const { rows } = await query(
        `INSERT INTO messages
           (room_id, sender_id, sender_name, sender_avatar, msg_type, content)
         VALUES ($1,$2,$3,$4,'text',$5)
         RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                   sender_name AS "senderName", sender_avatar AS "senderAvatar",
                   msg_type AS "type", content, created_at AS "createdAt"`,
        [roomId, botId, botName, botInfo[0]?.avatar_base64 || null, msgContent]
      )
      msg = rows[0]
    } catch {
      const { rows } = await query(
        `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
         VALUES ($1,$2,$3,'text',$4)
         RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                   sender_name AS "senderName",
                   msg_type AS "type", content, created_at AS "createdAt"`,
        [roomId, botId, botName, msgContent]
      )
      msg = rows[0]
    }

    // 7) WS — 신규 방이면 room_created 먼저, 그 후 message 전달
    const roomData = {
      id: roomId, type: 'direct', scope: 'global',
      name: botName, status: null, members: [botId, userId],
      isBotRoom: true,
    }
    if (isNewRoom) {
      sendToUser(userId, { type: 'room_created', room: roomData })
    }
    sendToUser(userId, { type: 'message', message: { ...msg, roomId } })

    // 8) notification_logs 이력 (관리자 통계용)
    await query(
      `INSERT INTO notification_logs
         (user_id, channel, template_id, event_type, variables, status, cost, sent_at)
       VALUES ($1,'inapp',$2,$3,$4,'success',0,NOW())`,
      [userId, tpl.id, eventType, JSON.stringify(variables)]
    ).catch(() => {})

    log.debug(`[alimtalk] 발송완료 room:${roomId} user:${userId} event:${eventType}`)
  } catch (e) { log.error('[alimtalk]', e.message) }
}


// ── 자체 알림톡 수신함 REST API ────────────────────────────────
// GET /api/notifications — 내 알림 목록
app.get('/api/notifications', auth, async (req, res) => {
  try {
    const limit  = Math.min(parseInt(req.query.limit) || 30, 100)
    const offset = parseInt(req.query.offset) || 0
    const { rows } = await query(
      `SELECT * FROM user_notifications
       WHERE user_id=$1 AND is_deleted=FALSE
       ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [req.user.id, limit, offset]
    )
    const { rows: cnt } = await query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_read=FALSE THEN 1 ELSE 0 END) AS unread
       FROM user_notifications WHERE user_id=$1 AND is_deleted=FALSE`,
      [req.user.id]
    )
    res.json({ notifications: rows, total: Number(cnt[0].total), unread: Number(cnt[0].unread) })
  } catch (e) { res.status(500).json({ error:'서버 오류' }) }
})

// PUT /api/notifications/read — 읽음 처리
app.put('/api/notifications/read', auth, async (req, res) => {
  const { ids, all } = req.body
  try {
    if (all) {
      await query(
        `UPDATE user_notifications SET is_read=TRUE
         WHERE user_id=$1 AND is_read=FALSE AND is_deleted=FALSE`, [req.user.id]
      )
    } else if (Array.isArray(ids) && ids.length) {
      await query(
        `UPDATE user_notifications SET is_read=TRUE
         WHERE user_id=$1 AND id=ANY($2::uuid[]) AND is_deleted=FALSE`,
        [req.user.id, ids]
      )
    }
    res.json({ ok: true })
  } catch (e) { res.status(500).json({ error:'서버 오류' }) }
})

// DELETE /api/notifications — 소프트 삭제
app.delete('/api/notifications', auth, async (req, res) => {
  const { ids, all } = req.body
  try {
    if (all) {
      await query(`UPDATE user_notifications SET is_deleted=TRUE WHERE user_id=$1`, [req.user.id])
    } else if (Array.isArray(ids) && ids.length) {
      await query(
        `UPDATE user_notifications SET is_deleted=TRUE WHERE user_id=$1 AND id=ANY($2::uuid[])`,
        [req.user.id, ids]
      )
    }
    res.json({ ok: true })
  } catch (e) { res.status(500).json({ error:'서버 오류' }) }
})

module.exports = { app, server };
// ── 통합 검색 ──────────────────────────────────────────────────
// GET /api/search?q={keyword}
// [v2 2026-05-06] 통합 검색 5개 카테고리 — 사람 / 채팅방 / 메시지 / 메모 / 쪽지
//   - 회원구분(사내/ERP/파트너) 필터 없음 — 결과 행에 배지로만 표시
//   - 사람: 협업 정책에 맞게 노출 가능한 사용자 (방안 A)
//   - 채팅방: 내가 멤버인 방 중 이름 일치
//   - 응답 포맷: { users[], rooms[], messages[], memos[], notes[] }
app.get('/api/search', auth, async (req, res) => {
  const q = (req.query.q || '').trim()
  if (!q) return res.json({ users: [], rooms: [], messages: [], memos: [], notes: [] })
  const like = `%${q}%`
  try {
    // ── 사람: 같은 테넌트 + 협업 가능한 외부 사용자 + 같은 방 멤버
    //   group_access_policies 기반 협업 정책 적용 (purpose='view')
    //   파트너(member_type=2)는 초청 ERP사 멤버만 검색됨
    //   1회성(member_type=9)은 검색에서 제외
    const { rows: myTypeRow } = await query(
      `SELECT t.member_type FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1 LIMIT 1`,
      [req.user.id]
    )
    const myMemberType = Number(myTypeRow[0]?.member_type ?? 1)

    let userSql, userParams
    if (myMemberType === 2) {
      // 파트너 — 초청 ERP사 멤버 + 같은 방 멤버 중에서만
      userSql = `
        SELECT DISTINCT
          u.id, u.username, u.email, u.avatar_base64 AS "avatarUrl",
          (t.tenant_type=1) AS "isErpMember",
          u.alias_seq AS "aliasSeq", t.member_type AS "memberType",
          t.id AS "tenantId", t.tenant_name AS "tenantName"
        FROM users u
        JOIN tenants t ON t.id = u.tenant_id
        WHERE u.id != $1
          AND u.is_approved = TRUE AND u.is_active = TRUE
          AND t.is_active = TRUE
          AND (u.username ILIKE $2 OR u.email ILIKE $2)
          AND (
            u.tenant_id IN (
              SELECT pi.tenant_id FROM partner_invites pi WHERE pi.partner_id = $1
            )
            OR u.id IN (
              SELECT DISTINCT rm2.user_id
              FROM room_members rm1
              JOIN room_members rm2 ON rm2.room_id = rm1.room_id AND rm2.user_id != rm1.user_id
              WHERE rm1.user_id = $1
            )
          )
        ORDER BY t.tenant_name, u.username
        LIMIT 30`
      userParams = [req.user.id, like]
    } else {
      // ERP/사내 — 같은 테넌트 + 협업 가능한 외부 (1회성 제외)
      userSql = `
        SELECT DISTINCT
          u.id, u.username, u.email, u.avatar_base64 AS "avatarUrl",
          (t.tenant_type=1) AS "isErpMember",
          u.alias_seq AS "aliasSeq", t.member_type AS "memberType",
          t.id AS "tenantId", t.tenant_name AS "tenantName"
        FROM users u
        JOIN tenants t ON t.id = u.tenant_id
        WHERE u.id != $1
          AND u.is_approved = TRUE AND u.is_active = TRUE
          AND t.is_active = TRUE
          AND t.member_type != 9
          AND (u.username ILIKE $2 OR u.email ILIKE $2)
          AND (
            u.tenant_id = $3
            OR (
              u.is_external_visible = TRUE
              AND EXISTS (
                SELECT 1 FROM group_access_policies p
                WHERE p.from_type = $4 AND p.to_type = t.member_type
                  AND (p.allow_direct = TRUE OR p.allow_group = TRUE OR p.allow_note = TRUE)
              )
            )
          )
        ORDER BY t.tenant_name, u.username
        LIMIT 30`
      userParams = [req.user.id, like, req.user.tenantId, myMemberType]
    }
    const { rows: users } = await query(userSql, userParams)

    // ── 채팅방: 내가 멤버인 방 중 이름 일치
    //   1:1 채팅방은 name이 비어 있을 수 있어 상대방 이름으로 검색
    const { rows: rooms } = await query(
      `SELECT DISTINCT r.id,
              r.name,
              r.type,
              r.scope,
              ARRAY(
                SELECT rm2.user_id FROM room_members rm2 WHERE rm2.room_id = r.id
              ) AS members,
              (SELECT COUNT(*) FROM room_members rm3 WHERE rm3.room_id = r.id)::int AS "memberCount",
              -- [CHANGE 2026-06-24] 모든 메시지 타입 포함 + 삭제메시지 처리
              (SELECT CASE
                        WHEN COALESCE(m.is_deleted,FALSE) THEN '메시지가 삭제되었습니다'
                        WHEN m.msg_type='image' THEN '사진'
                        WHEN m.msg_type='file'  THEN '파일'
                        WHEN m.msg_type='video_invite' OR m.msg_type='voice_invite' THEN '통화'
                        WHEN m.msg_type='callRecord' OR m.msg_type='call_record' THEN '통화'
                        WHEN m.msg_type='system' THEN m.content
                        ELSE m.content
                      END
                 FROM messages m
                WHERE m.room_id = r.id
                ORDER BY m.created_at DESC LIMIT 1) AS "lastMessage",
              (SELECT m.created_at FROM messages m
                WHERE m.room_id = r.id ORDER BY m.created_at DESC LIMIT 1) AS "lastMessageAt"
         FROM rooms r
         JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = $1
        WHERE r.name ILIKE $2
        ORDER BY "lastMessageAt" DESC NULLS LAST
        LIMIT 20`,
      [req.user.id, like]
    )

    // ── 메시지: 내가 입장한 이후 메시지 중 content ILIKE 검색
    const { rows: messages } = await query(
      `SELECT m.id,
              m.room_id            AS "roomId",
              r.name               AS "roomName",
              r.type               AS "roomType",
              r.scope              AS "roomScope",
              m.sender_id          AS "senderId",
              m.sender_name        AS "senderName",
              m.sender_tenant_name AS "senderTenantName",
              m.content,
              m.created_at         AS "createdAt",
              ARRAY(
                SELECT rm2.user_id
                FROM room_members rm2
                WHERE rm2.room_id = r.id
              ) AS members
         FROM messages m
         JOIN rooms r         ON r.id = m.room_id
         JOIN room_members rm ON rm.room_id = m.room_id AND rm.user_id = $1
        WHERE m.msg_type = 'text'
          AND m.content ILIKE $2
          AND m.created_at >= rm.joined_at
        ORDER BY m.created_at DESC
        LIMIT 30`,
      [req.user.id, like]
    )

    // ── 메모: 본인 메모 제목·내용 검색
    const { rows: memos } = await query(
      `SELECT id, title, content, updated_at AS "updatedAt"
         FROM memos
        WHERE user_id = $1
          AND is_deleted = FALSE
          AND (title ILIKE $2 OR content ILIKE $2)
        ORDER BY updated_at DESC
        LIMIT 20`,
      [req.user.id, like]
    )

    // ── 쪽지: 받은 쪽지(미삭제) 제목·내용 검색
    // notes 테이블은 sender_id만 가지므로 users JOIN으로 이름 조회
    const { rows: notes } = await query(
      `SELECT n.id, n.subject, n.content,
              u.username AS "senderName",
              n.created_at AS "createdAt"
         FROM notes n
         JOIN users u ON u.id = n.sender_id
        WHERE n.receiver_id = $1
          AND n.deleted_receiver = FALSE
          AND (n.subject ILIKE $2 OR n.content ILIKE $2)
        ORDER BY n.created_at DESC
        LIMIT 20`,
      [req.user.id, like]
    )

    res.json({ users, rooms, messages, memos, notes })
  } catch (e) {
    log.error('[search]', e)
    res.status(500).json({ error: '서버 오류' })
  }
})
// ══════════════════════════════════════════════════════════════
//  조직 관리 API
//  GET    /api/org/members          — 내 조직 구성원 목록 (신청자만 조회 가능)
//  POST   /api/org/members          — 추가 사용자 신청 (신청자만)
//  DELETE /api/org/members/:userId  — 구성원 탈퇴 처리 (신청자만)
// ══════════════════════════════════════════════════════════════

// GET /api/org/members — 조직 구성원 목록 + 조직 정보
app.get('/api/org/members', auth, async (req, res) => {
  try {
    // 내 조직 정보
    const { rows: tenantRows } = await query(
      `SELECT id, tenant_id, tenant_name, member_type, tenant_type FROM tenants WHERE id=$1 LIMIT 1`,
      [req.user.tenantId]
    )
    if (!tenantRows.length) return res.status(404).json({ error: '조직을 찾을 수 없습니다' })
    const tenant = tenantRows[0]

    // 구성원 목록 (is_active=TRUE 유저만)
    const { rows: members } = await query(
      `SELECT u.id, u.username, u.email, u.phone, u.is_primary, t.member_type, u.created_at, u.approved_at
         FROM users u JOIN tenants t ON t.id=u.tenant_id
        WHERE u.tenant_id=$1 AND u.is_active=TRUE AND t.member_type != 0
        ORDER BY u.is_primary DESC, u.created_at ASC`,
      [req.user.tenantId]
    )

    // 추가 신청 목록 (대기 + 승인완료 모두)
    const { rows: allRequests } = await query(
      `SELECT id, username, email, status, created_at, reviewed_at
         FROM org_member_requests
        WHERE tenant_id=$1 AND status IN ('pending','approved')
        ORDER BY created_at DESC`,
      [req.user.tenantId]
    )

    res.json({ tenant, members, pendingRequests: allRequests })
  } catch (e) { log.error('[org/members]', e); res.status(500).json({ error: '서버 오류' }) }
})

// POST /api/org/members — 사용자 추가 신청 (신청자만)
app.post('/api/org/members', auth, async (req, res) => {
  // [FIX 2026-04-30 v24] 이메일 대소문자 무시
  const { username } = req.body
  const email = normalizeEmail(req.body.email)
  if (!username?.trim()) return res.status(400).json({ error: '이름을 입력하세요' })
  if (!email || !email.includes('@')) return res.status(400).json({ error: '유효한 이메일을 입력하세요' })

  // is_primary 확인
  const { rows: me } = await query('SELECT is_primary FROM users WHERE id=$1', [req.user.id])
  if (!me.length || !me[0].is_primary)
    return res.status(403).json({ error: '추가 사용자 신청은 신청자(조직 관리자)만 가능합니다' })

  try {
    // 이메일 중복 확인
    const { rows: dup } = await query(
      'SELECT id FROM users WHERE email=$1 UNION SELECT id FROM org_member_requests WHERE email=$1 AND status=\'pending\'',
      [email]
    )
    if (dup.length) return res.status(409).json({ error: '이미 등록되었거나 신청 중인 이메일입니다' })

    const { rows } = await query(
      `INSERT INTO org_member_requests (tenant_id, requested_by, username, email)
       VALUES ($1,$2,$3,$4) RETURNING id, username, email, status, created_at`,
      [req.user.tenantId, req.user.id, username.trim(), email]
    )
    res.status(201).json({ message: '추가 신청이 접수되었습니다. 관리자 승인 후 안내드립니다.', request: rows[0] })
  } catch (e) { log.error('[org/members/add]', e); res.status(500).json({ error: '서버 오류' }) }
})

// DELETE /api/org/requests/:id — 추가 신청 취소 (신청자만, 대기 상태만)
app.delete('/api/org/requests/:id', auth, async (req, res) => {
  const { rows: me } = await query('SELECT is_primary FROM users WHERE id=$1', [req.user.id])
  if (!me.length || !me[0].is_primary)
    return res.status(403).json({ error: '신청자(조직 관리자)만 취소할 수 있습니다' })
  try {
    const { rows } = await query(
      `DELETE FROM org_member_requests
        WHERE id=$1 AND tenant_id=$2 AND status='pending'
       RETURNING id`,
      [req.params.id, req.user.tenantId]
    )
    if (!rows.length) return res.status(404).json({ error: '취소할 수 없는 신청입니다' })
    res.json({ message: '신청이 취소되었습니다' })
  } catch (e) { log.error('[org/requests/cancel]', e); res.status(500).json({ error: '서버 오류' }) }
})

// DELETE /api/org/members/:userId — 구성원 탈퇴 처리 (신청자만, 본인 제외)
app.delete('/api/org/members/:userId', auth, async (req, res) => {
  const { userId } = req.params

  // is_primary 확인
  const { rows: me } = await query('SELECT is_primary FROM users WHERE id=$1', [req.user.id])
  if (!me.length || !me[0].is_primary)
    return res.status(403).json({ error: '탈퇴 처리는 신청자(조직 관리자)만 가능합니다' })

  if (userId === req.user.id)
    return res.status(400).json({ error: '본인은 탈퇴 처리할 수 없습니다' })

  try {
    // 같은 테넌트 소속인지 확인
    const { rows: target } = await query(
      'SELECT id, username, tenant_id FROM users WHERE id=$1 AND tenant_id=$2 AND is_active=TRUE',
      [userId, req.user.tenantId]
    )
    if (!target.length) return res.status(404).json({ error: '해당 구성원을 찾을 수 없습니다' })

    // is_active=FALSE 소프트 탈퇴
    await query('UPDATE users SET is_active=FALSE, updated_at=NOW() WHERE id=$1', [userId])
    res.json({ message: `${target[0].username}님이 탈퇴 처리되었습니다` })
  } catch (e) { log.error('[org/members/delete]', e); res.status(500).json({ error: '서버 오류' }) }
})

// GET /api/admin/org-requests — 조직 추가 신청 목록 (관리자)
app.get('/api/admin/org-requests', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT r.*, t.tenant_name, u.username AS requester_name
         FROM org_member_requests r
         JOIN tenants t ON t.id = r.tenant_id
         JOIN users   u ON u.id = r.requested_by
        ORDER BY r.created_at DESC
        LIMIT 100`
    )
    res.json(rows)
  } catch (e) { log.error('[admin/org-requests]', e); res.status(500).json({ error: '서버 오류' }) }
})

// PUT /api/admin/org-requests/:id/approve — 추가 신청 승인 (관리자)
app.put('/api/admin/org-requests/:id/approve', adminAuth, async (req, res) => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      'SELECT * FROM org_member_requests WHERE id=$1 AND status=$2',
      [req.params.id, 'pending']
    )
    if (!rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: '신청을 찾을 수 없습니다' }) }
    const r = rows[0]

    // 이메일 중복 재확인
    const { rows: dup } = await client.query('SELECT id FROM users WHERE email=$1', [r.email])
    if (dup.length) { await client.query('ROLLBACK'); return res.status(409).json({ error: '이미 가입된 이메일입니다' }) }

    // 임시 비밀번호 생성
    const tempPw = crypto.randomBytes(4).toString('hex').toUpperCase()
    const hashed = await bcrypt.hash(tempPw, 10)

    // 유저 생성 (is_primary=FALSE, 일반사용자)
    const aliasSeq = await getNextAliasSeq(client, r.tenant_id, r.username)
    const { rows: uRows } = await client.query(
      `INSERT INTO users (tenant_id, username, email, password, alias_seq, is_approved, is_primary)
       VALUES ($1,$2,$3,$4,$5,TRUE,FALSE) RETURNING id, email`,
      [r.tenant_id, r.username, r.email, hashed, aliasSeq]
    )

    // reviewed_by: 관리자 ID가 users 테이블에 없으면 NULL 처리 (DB 초기화 후 토큰 불일치 방어)
    const { rows: adminCheck } = await client.query(
      'SELECT id FROM users WHERE id=$1 LIMIT 1', [req.user.id]
    )
    const reviewedBy = adminCheck.length ? req.user.id : null

    // 신청 상태 업데이트
    await client.query(
      `UPDATE org_member_requests SET status='approved', reviewed_by=$1, reviewed_at=NOW() WHERE id=$2`,
      [reviewedBy, req.params.id]
    )
    await client.query('COMMIT')

    // 승인 이메일 (임시 비밀번호 포함)
    try {
      await sendMail({
        to: r.email,
        subject: '[assetTalk] 조직 구성원으로 추가되었습니다',
        html: ML.shell({
          subject: '조직 구성원으로 추가되었습니다',
          accent:  'success',
          preheader: `${r.username}님이 조직 구성원으로 추가되었습니다.`,
          body:
            ML.badge('조직 추가') +
            ML.title('조직 구성원으로 추가되었습니다') +
            ML.intro(`안녕하세요, <strong style="color:#0f172a;">${r.username}</strong>님.<br>assetTalk 조직 구성원으로 추가 승인되었습니다.`) +
            ML.table([
              ['로그인 이메일', r.email],
            ]) +
            ML.pwBox('임시 비밀번호', tempPw) +
            ML.callout('⚠️ 로그인 후 <strong>반드시 비밀번호를 변경</strong>하세요.', 'warn') +
            ML.button('로그인하기 →', ML.loginUrl()),
        }),
      })
    } catch (mailErr) { log.error('[org-requests/approve:mail]', mailErr.message) }

    res.json({ message: '승인 완료', user: uRows[0] })
  } catch (e) {
    await client.query('ROLLBACK')
    log.error('[admin/org-requests/approve]', e)
    res.status(500).json({ error: '서버 오류' })
  } finally { client.release() }
})

// ══════════════════════════════════════════════════════════════
//  차단 관리 API
//  GET    /api/blocks           — 내 차단 목록
//  POST   /api/blocks           — 사용자 차단
//  DELETE /api/blocks/:userId   — 차단 해제
// ══════════════════════════════════════════════════════════════

// GET /api/blocks — 내가 차단한 목록
app.get('/api/blocks', auth, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT ub.id, ub.blocked_id, u.username, u.email,
              u.avatar_base64, t.tenant_name, ub.created_at
         FROM user_blocks ub
         JOIN users   u ON u.id  = ub.blocked_id
         JOIN tenants t ON t.id  = u.tenant_id
        WHERE ub.blocker_id = $1
        ORDER BY ub.created_at DESC`,
      [req.user.id]
    )
    res.json(rows)
  } catch (e) { log.error('[blocks/list]', e); res.status(500).json({ error: '서버 오류' }) }
})

// POST /api/blocks — 사용자 차단
app.post('/api/blocks', auth, async (req, res) => {
  const { targetUserId } = req.body
  if (!targetUserId) return res.status(400).json({ error: '차단 대상을 입력하세요' })
  if (targetUserId === req.user.id) return res.status(400).json({ error: '자기 자신을 차단할 수 없습니다' })
  try {
    await query(
      `INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [req.user.id, targetUserId]
    )
    // 기존 1:1 채팅방 조회
    const { rows: dmRooms } = await query(
      `SELECT r.id FROM rooms r
       WHERE r.type='direct'
         AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$1)
         AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$2)
         AND (SELECT COUNT(*) FROM room_members rm WHERE rm.room_id=r.id)=2 LIMIT 1`,
      [req.user.id, targetUserId]
    )
    if (dmRooms.length) {
      const roomId = dmRooms[0].id
      // [FIX 2026-06-24] 시스템 메시지 저장 + WS broadcast (기존: INSERT 만 → 재접속 전 미표시)
      // [CHANGE 2026-06-24] '상대방' → 이름 사용 (해제 메시지와 통일, 차단한 사용자 화면에서도 자연스럽게)
      const actorName = cleanDisplayName(req.user.displayName, req.user.username)
      const { rows: sysMsg } = await query(
        `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
         VALUES ($1, $2, $3, 'system', $4)
         RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                   sender_name AS "senderName", msg_type AS type,
                   content, created_at AS "createdAt"`,
        [roomId, req.user.id, actorName, `${actorName}님이 차단했습니다.`]
      )
      // 방 양쪽에 시스템 메시지 실시간 표시 (별도 알림 없음)
      if (sysMsg.length) {
        await broadcast(roomId, { type: 'message', message: sysMsg[0] })
      }
      // WS: user_blocked → 차단 당한 상대방(B) 입력창 비활성화
      sendToUser(targetUserId, {
        type: 'user_blocked',
        roomId,
        blockerId: req.user.id,
      })
      // [NEW 2026-06-24] 양방향 차단 — 차단한 본인(A) 입력창도 비활성화
      sendToUser(req.user.id, {
        type: 'user_blocked',
        roomId,
        blockerId: req.user.id,
      })
    }
    res.json({ message: '차단 완료' })
  } catch (e) { log.error('[blocks/add]', e); res.status(500).json({ error: '서버 오류' }) }
})

// DELETE /api/blocks/:userId — 차단 해제
app.delete('/api/blocks/:userId', auth, async (req, res) => {
  const targetUserId = req.params.userId
  try {
    await query(
      `DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2`,
      [req.user.id, targetUserId]
    )
    // 기존 1:1 채팅방 조회
    const { rows: dmRooms } = await query(
      `SELECT r.id FROM rooms r
       WHERE r.type='direct'
         AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$1)
         AND EXISTS(SELECT 1 FROM room_members rm WHERE rm.room_id=r.id AND rm.user_id=$2)
         AND (SELECT COUNT(*) FROM room_members rm WHERE rm.room_id=r.id)=2 LIMIT 1`,
      [req.user.id, targetUserId]
    )
    if (dmRooms.length) {
      const roomId = dmRooms[0].id
      const actorName = cleanDisplayName(req.user.displayName, req.user.username)
      // 시스템 메시지 삽입 후 broadcast (A, B 모두 수신)
      const { rows: msgRows } = await query(
        `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content)
         VALUES ($1, $2, $3, 'system', $4)
         RETURNING id, room_id AS "roomId", sender_id AS "senderId",
                   sender_name AS "senderName", msg_type AS "type",
                   content, created_at AS "createdAt"`,
        [roomId, req.user.id, actorName,
         `${actorName}님이 차단을 해제했습니다.`]
      )
      if (msgRows.length) {
        await broadcast(roomId, { type: 'message', message: msgRows[0] })
      }
      // WS: user_unblocked → 차단 해제된 상대방(B) 입력창 활성화
      sendToUser(targetUserId, {
        type: 'user_unblocked',
        roomId,
        blockerId: req.user.id,
      })
      // [NEW 2026-06-24] 양방향 — 해제한 본인(A) 입력창도 활성화
      sendToUser(req.user.id, {
        type: 'user_unblocked',
        roomId,
        blockerId: req.user.id,
      })
    }
    res.json({ message: '차단 해제 완료' })
  } catch (e) { log.error('[blocks/remove]', e); res.status(500).json({ error: '서버 오류' }) }
})

// ══════════════════════════════════════════════════════════════
// 녹취 관리 API
// ══════════════════════════════════════════════════════════════


// ══════════════════════════════════════════════════════════════
// 녹취 파일 암호화/복호화 (AES-256-GCM)
// ══════════════════════════════════════════════════════════════
// AES_KEY 우선 > REC_ENC_KEY > 랜덤(서버 재시작 시 복호화 불가)
const _rawKey = process.env.AES_KEY || process.env.REC_ENC_KEY || (() => {
  log.warn('[recordings] ⚠️ AES_KEY 미설정 — 랜덤 키 사용. 재시작 시 기존 파일 복호화 불가!')
  return crypto.randomBytes(32).toString('hex')
})()
const REC_ENC_KEY = Buffer.from(_rawKey, 'hex').slice(0, 32)
log.info(`[recordings] AES 키 출처: ${process.env.AES_KEY ? 'AES_KEY' : process.env.REC_ENC_KEY ? 'REC_ENC_KEY' : '랜덤'} | ${_rawKey.slice(0,8)}...`)

/**
 * 녹취 파일 스트림 암호화 저장
 * 파일 앞 28바이트: [IV(12)] + [authTag(16)]
 */
function encryptRecordingFile(srcPath, destPath, cb) {
  const iv     = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', REC_ENC_KEY, iv)
  const input  = fs.createReadStream(srcPath)
  const output = fs.createWriteStream(destPath)

  // 헤더: IV + authTag 자리 (authTag는 암호화 후 기록)
  const header = Buffer.alloc(28) // iv(12) + tag(16)
  iv.copy(header, 0)
  output.write(header) // 자리 먼저 확보

  const chunks = []
  cipher.on('data', chunk => chunks.push(chunk))
  cipher.on('end', () => {
    const tag        = cipher.getAuthTag()
    const encrypted  = Buffer.concat(chunks)

    // destPath를 다시 열어 header(authTag) 위치 패치
    const fd = fs.openSync(destPath, 'r+')
    fs.writeSync(fd, tag, 0, 16, 12) // offset 12 = after IV
    fs.closeSync(fd)

    fs.appendFileSync(destPath, encrypted)
    cb(null)
  })
  cipher.on('error', cb)
  input.on('error', cb)
  input.pipe(cipher)
}

/**
 * 암호화된 녹취 파일을 스트림으로 복호화 출력
 */
function decryptRecordingStream(encPath, res) {
  const fd     = fs.openSync(encPath, 'r')
  const header = Buffer.alloc(28)
  fs.readSync(fd, header, 0, 28, 0)
  fs.closeSync(fd)

  const iv      = header.slice(0, 12)
  const authTag = header.slice(12, 28)
  const decipher = crypto.createDecipheriv('aes-256-gcm', REC_ENC_KEY, iv)
  decipher.setAuthTag(authTag)

  const input = fs.createReadStream(encPath, { start: 28 })
  input.pipe(decipher).pipe(res)
  decipher.on('error', (e) => {
    log.error('[rec-decrypt] 복호화 실패:', e.message)
    if (!res.headersSent) res.status(500).json({ error: '복호화 실패' })
  })
}

// ── 녹취 전용 multer (uploads/recordings/user 하위 저장) ──────────
// [CHANGE 2026-06-24] 사용자별 녹취 → recordings/user
const recordingsDir = path.join(__dirname, 'uploads', 'recordings', 'user')
if (!fs.existsSync(recordingsDir)) {
  fs.mkdirSync(recordingsDir, { recursive: true })
  try { fs.chmodSync(recordingsDir, 0o777) } catch (_) {}
  log.debug('[recordings] 디렉토리 생성:', recordingsDir)
}

// talk_YYYYMMDDHHMM_ 형식으로 저장 (webm → wav ffmpeg 변환)
const recStorage = multer.diskStorage({
  destination: recordingsDir,
  filename: (req, file, cb) => {
    const now = new Date()
    const ts  = now.getFullYear().toString()
      + String(now.getMonth()+1).padStart(2,'0')
      + String(now.getDate()).padStart(2,'0')
      + String(now.getHours()).padStart(2,'0')
      + String(now.getMinutes()).padStart(2,'0')
    // 서버에서 webm→wav 변환 예정이므로 임시 .webm으로 저장 (UUID 8자리 포함)
    const uid = uuidv4().replace(/-/g,'').slice(0,8)
    cb(null, `talk_${ts}_${uid}.webm`)
  },
})
const recUpload = multer({
  storage: recStorage,
  limits: { fileSize: 100 * 1024 * 1024 }, // [PERF] 500MB→100MB (Node.js 힙 압박 방지)
  fileFilter: (req, file, cb) => {
    const allowed = ['.webm', '.mp4', '.ogg', '.wav']
    const ext = path.extname(file.originalname).toLowerCase()
    cb(null, allowed.includes(ext) || ext === '')
  },
})

// 녹취 파일 자동 삭제 스케줄러 시작 (테이블은 초기 SQL에서 생성됨)
scheduleRecordingCleanup()

// ── POST /api/recordings/upload — 녹취 파일 서버 저장 (평문 wav) ─────────
app.post('/api/recordings/upload', auth, recUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '파일 없음' })
    const {
      roomId, durationSec = 0, startedAt,
      participants = '[]',
      ownerOnly = 'false',  // [FIX] 개인 제공용: 평문 저장
    } = req.body
    const isOwnerOnly = ownerOnly === 'true' || ownerOnly === true

    const rawPath  = req.file.path  // webm 임시 파일
    const baseName = path.basename(rawPath, '.webm')  // talk_YYYYMMDDHHMM_
    const wavPath  = path.join(recordingsDir, baseName + '.wav')

    // ── ffmpeg: webm(opus) → wav 변환 (암호화 없이 원본 저장) ──
    await new Promise((resolve, reject) => {
      const { execFile } = require('child_process')
      execFile('ffmpeg', [
        '-y',               // 덮어쓰기
        '-i', rawPath,      // 입력: webm
        '-vn',              // 비디오 트랙 제거
        '-acodec', 'pcm_s16le',  // PCM 16-bit (표준 wav)
        '-ar', '44100',     // 샘플레이트 44.1kHz
        '-ac', '2',         // 스테레오
        wavPath             // 출력: wav
      ], { timeout: 120000 }, (err, stdout, stderr) => {
        if (err) {
          log.warn('[recordings] ffmpeg 변환 실패 — webm 원본 유지:', err.message)
          resolve(false)  // 변환 실패해도 webm으로 저장 계속
        } else {
          fs.unlink(rawPath, () => {})  // 임시 webm 삭제
          resolve(true)
        }
      })
    }).then(converted => {
      req.file._wavConverted = converted
      req.file._finalPath    = converted ? wavPath : rawPath
      req.file._finalName    = converted ? baseName + '.wav' : req.file.filename
    })

    const wavFinalPath = req.file._finalPath
    const wavFinalName = req.file._finalName
    const encPath      = wavFinalPath + '.enc'

    // ── AES-256-GCM 암호화 — ownerOnly(개인 제공용)이면 평문 유지 ──
    let encrypted = false
    if (!isOwnerOnly) {
      await new Promise((resolve) => {
        encryptRecordingFile(wavFinalPath, encPath, (err) => {
          if (err) {
            log.warn('[recordings] 암호화 실패 — 평문 wav 유지:', err.message)
            resolve()
          } else {
            fs.unlink(wavFinalPath, () => {})  // 평문 wav 즉시 삭제
            encrypted = true
            resolve()
          }
        })
      })
    } else {
      log.info('[recordings] ownerOnly 녹취 — 평문 저장 (암호화 생략)')
    }

    const finalPath = encrypted ? encPath : wavFinalPath
    const finalName = encrypted ? wavFinalName + '.enc' : wavFinalName
    const stat      = fs.statSync(finalPath)

    const { rows } = await query(
      `INSERT INTO recordings
         (room_id, file_name, file_path, file_size, duration_sec, recorded_by, participants, started_at, encrypted)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, file_name AS "fileName", file_size AS "fileSize",
                 duration_sec AS "durationSec", created_at AS "createdAt"`,
      [
        roomId || null,
        finalName,
        finalPath,
        stat.size,
        parseInt(durationSec) || 0,
        req.user.id,
        participants,
        startedAt || new Date(),
        encrypted,
      ]
    )
    log.debug(`[recordings] 저장완료: ${finalName} | 암호화:${encrypted} | ${(stat.size/1024/1024).toFixed(1)}MB`)
    res.json({ ok: true, recording: rows[0] })
  } catch (e) {
    log.error('[recordings/upload]', e)
    if (req.file?.path) fs.unlink(req.file.path, () => {})
    res.status(500).json({ error: '녹취 저장 실패' })
  }
})

// ── GET /api/recordings — 내 녹취 목록 ───────────────────────
app.get('/api/recordings', auth, async (req, res) => {
  try {
    const userId = req.user.id
    const isAdmin = req.query.admin === 'true' && req.user.isAdmin

    let rows
    if (isAdmin) {
      // 관리자: 전체 목록
      const r = await query(
        `SELECT r.id, r.room_id AS "roomId", r.file_name AS "fileName",
                r.file_size AS "fileSize", r.duration_sec AS "durationSec",
                r.participants, r.started_at AS "startedAt",
                r.created_at AS "createdAt", r.expires_at AS "expiresAt",
                u.username AS "recordedBy"
         FROM recordings r
         LEFT JOIN users u ON u.id = r.recorded_by
         ORDER BY r.created_at DESC LIMIT 200`
      )
      rows = r.rows
    } else {
      // 일반 사용자: 본인이 녹화했거나 participants에 포함된 것
      const r = await query(
        `SELECT r.id, r.room_id AS "roomId", r.file_name AS "fileName",
                r.file_size AS "fileSize", r.duration_sec AS "durationSec",
                r.participants, r.started_at AS "startedAt",
                r.created_at AS "createdAt", r.expires_at AS "expiresAt",
                u.username AS "recordedBy"
         FROM recordings r
         LEFT JOIN users u ON u.id = r.recorded_by
         WHERE r.recorded_by = $1
            OR r.participants @> $2::jsonb
         ORDER BY r.created_at DESC LIMIT 100`,
        [userId, JSON.stringify([{ id: userId }])]
      )
      rows = r.rows
    }
    res.json(rows)
  } catch (e) {
    log.error('[recordings/list]', e)
    res.status(500).json({ error: '목록 조회 실패' })
  }
})

// ── GET /api/recordings/:id/download — 녹취 파일 다운로드 ─────
app.get('/api/recordings/:id/download', auth, async (req, res) => {
  try {
    const userId = req.user.id
    const { rows } = await query(
      `SELECT * FROM recordings WHERE id=$1`, [req.params.id]
    )
    if (!rows.length) return res.status(404).json({ error: '녹취 없음' })
    const rec = rows[0]

    // 권한: 녹화자 본인 또는 participants에 포함 또는 관리자
    const parts = Array.isArray(rec.participants) ? rec.participants : []
    const isMine = rec.recorded_by === userId
    const isParticipant = parts.some(p => p.id === userId || p.userId === userId)
    const isAdmin = req.user.isAdmin
    if (!isMine && !isParticipant && !isAdmin) {
      return res.status(403).json({ error: '접근 권한 없음' })
    }

    // 열람 로그 기록
    await query(
      `INSERT INTO recording_access_log (recording_id, user_id, action)
       VALUES ($1, $2, 'download')`,
      [rec.id, userId]
    ).catch(() => {})

    // 파일 존재 확인 후 복호화 스트리밍
    if (!fs.existsSync(rec.file_path)) {
      return res.status(404).json({ error: '파일 없음 (서버에서 삭제됨)' })
    }
    // .wav.enc → 복호화 후 원본 .wav 파일명으로 다운로드
    const origName    = rec.file_name.replace(/\.enc$/, '')
    const ext         = path.extname(origName).toLowerCase()
    const contentType = ext === '.wav' ? 'audio/wav'
      : ext === '.mp4' ? 'video/mp4'
      : ext === '.ogg' ? 'audio/ogg'
      : 'audio/webm'
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(origName)}`)
    res.setHeader('Content-Type', contentType)
    if (rec.encrypted) {
      decryptRecordingStream(rec.file_path, res)  // AES-256-GCM 복호화 스트리밍
    } else {
      res.sendFile(path.resolve(rec.file_path))
    }
  } catch (e) {
    log.error('[recordings/download]', e)
    res.status(500).json({ error: '다운로드 실패' })
  }
})

// ── DELETE /api/recordings/:id — 녹취 삭제 (녹화자·관리자만) ──
app.delete('/api/recordings/:id', auth, async (req, res) => {
  try {
    const { rows } = await query(`SELECT * FROM recordings WHERE id=$1`, [req.params.id])
    if (!rows.length) return res.status(404).json({ error: '녹취 없음' })
    const rec = rows[0]
    if (rec.recorded_by !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({ error: '삭제 권한 없음' })
    }
    // 파일 삭제
    if (fs.existsSync(rec.file_path)) fs.unlinkSync(rec.file_path)
    await query(`DELETE FROM recordings WHERE id=$1`, [req.params.id])
    res.json({ ok: true })
  } catch (e) {
    log.error('[recordings/delete]', e)
    res.status(500).json({ error: '삭제 실패' })
  }
})



// ══════════════════════════════════════════════════════════════
// 녹취 자동 만료 삭제 스케줄러 (매일 02:00)
// ══════════════════════════════════════════════════════════════
function scheduleRecordingCleanup() {
  const runCleanup = async () => {
    try {
      const { rows } = await query(
        `SELECT id, file_path FROM recordings WHERE expires_at < NOW()`
      )
      let deleted = 0
      for (const rec of rows) {
        if (rec.file_path && fs.existsSync(rec.file_path)) {
          fs.unlinkSync(rec.file_path)
        }
        await query(`DELETE FROM recordings WHERE id=$1`, [rec.id])
        deleted++
      }
      if (deleted > 0) log.debug(`[rec-cleanup] 만료 녹취 ${deleted}건 자동 삭제`)
    } catch (e) {
      log.error('[rec-cleanup] 오류:', e.message)
    }
  }

  // 즉시 1회 실행 후 매 24시간
  runCleanup()
  setInterval(runCleanup, 24 * 60 * 60 * 1000)
}

// ── 알림톡 예약 발송 스케줄러 ─────────────────────────────────
// 1분마다 pending 예약 중 scheduled_at <= NOW() 인 것을 처리
;(async () => {
  async function runAlimtalkScheduler() {
    try {
      const { rows: due } = await query(
        `SELECT s.*, t.event_type
         FROM alimtalk_schedules s
         JOIN alimtalk_templates t ON t.id=s.template_id
         WHERE s.status='pending' AND s.scheduled_at <= NOW()
         ORDER BY s.scheduled_at ASC LIMIT 10`
      )
      for (const sched of due) {
        // 처리 중 상태 선점 (중복 방지)
        const { rows: locked } = await query(
          `UPDATE alimtalk_schedules SET status='sent', sent_at=NOW()
           WHERE id=$1 AND status='pending' RETURNING id`,
          [sched.id]
        )
        if (!locked.length) continue  // 이미 다른 프로세스가 처리

        const targets   = sched.targets === '"all"' || sched.targets === 'all'
          ? 'all' : sched.targets
        const variables = typeof sched.variables === 'object' ? sched.variables : {}

        let userIds = []
        if (targets === 'all') {
          const { rows } = await query(
            `SELECT u.id FROM users u JOIN tenants t ON t.id=u.tenant_id
             WHERE u.is_active=TRUE AND t.member_type != 0`
          )
          userIds = rows.map(r => r.id)
        } else if (Array.isArray(targets)) {
          userIds = targets
        }

        let sentCount = 0
        for (const userId of userIds) {
          try {
            await sendAlimtalk(userId, sched.event_type, variables)
            sentCount++
          } catch (e) { log.warn(`[alimtalk-sched] userId:${userId} 실패`) }
          if (sentCount % 100 === 0) await new Promise(r => setTimeout(r, 10))
        }

        await query(
          'UPDATE alimtalk_schedules SET sent_count=$1 WHERE id=$2',
          [sentCount, sched.id]
        )
        log.info(`[alimtalk-sched] 완료 id:${sched.id} 발송:${sentCount}건`)
      }
    } catch (e) { log.error('[alimtalk-sched] 오류:', e.message) }
  }

  // 서버 시작 후 10초 뒤 최초 실행, 이후 1분마다
  setTimeout(() => {
    async function scheduleNext() {
      try {
        const { rows } = await query(
          `SELECT EXTRACT(EPOCH FROM (scheduled_at - NOW())) * 1000 AS ms
           FROM alimtalk_schedules WHERE status='pending' ORDER BY scheduled_at ASC LIMIT 1`
        )
        const delay = rows.length ? Math.max(1000, Math.min(+rows[0].ms + 500, 60000)) : 60000
        setTimeout(async () => { await runAlimtalkScheduler(); scheduleNext() }, delay)
      } catch { setTimeout(scheduleNext, 60000) }
    }
    runAlimtalkScheduler()
    scheduleNext() // [PERF] 고정 1분 setInterval 대신 다음 예약 기반 동적 스케줄
  }, 10000)
})()

// ══════════════════════════════════════════════════════════════
// 녹취 디스크 사용량 조회
// ══════════════════════════════════════════════════════════════
function getRecordingsDiskUsage() {
  try {
    if (!fs.existsSync(recordingsDir)) return { bytes: 0, count: 0 }
    const files = fs.readdirSync(recordingsDir)
    let bytes = 0
    for (const f of files) {
      try { bytes += fs.statSync(path.join(recordingsDir, f)).size } catch {}
    }
    return { bytes, count: files.length, mb: (bytes / 1024 / 1024).toFixed(1) }
  } catch { return { bytes: 0, count: 0, mb: '0' } }
}

// ══════════════════════════════════════════════════════════════
// 관리자 녹취 관리 API
// ══════════════════════════════════════════════════════════════

// ── GET /api/admin/recordings — 전체 녹취 목록 ───────────────
app.get('/api/admin/recordings', adminAuth, async (req, res) => {
  try {
    const { page = 1, limit = 50, roomId, userId } = req.query
    const offset = (page - 1) * limit
    const conds = [], vals = []
    if (roomId) { conds.push(`r.room_id=$${vals.length+1}`); vals.push(roomId) }
    if (userId) { conds.push(`r.recorded_by=$${vals.length+1}`); vals.push(userId) }
    const where = conds.length ? 'WHERE ' + conds.join(' AND ') : ''

    const { rows } = await query(
      `SELECT r.id, r.room_id AS "roomId", r.file_name AS "fileName",
              r.file_size AS "fileSize", r.duration_sec AS "durationSec",
              r.participants, r.started_at AS "startedAt",
              r.created_at AS "createdAt", r.expires_at AS "expiresAt",
              r.encrypted,
              u.username AS "recordedBy",
              rm.name AS "roomName"
       FROM recordings r
       LEFT JOIN users u  ON u.id  = r.recorded_by
       LEFT JOIN rooms rm ON rm.id = r.room_id
       ${where}
       ORDER BY r.created_at DESC
       LIMIT $${vals.length+1} OFFSET $${vals.length+2}`,
      [...vals, limit, offset]
    )
    const disk = getRecordingsDiskUsage()
    res.json({ recordings: rows, disk })
  } catch (e) {
    log.error('[admin/recordings]', e)
    res.status(500).json({ error: '조회 실패' })
  }
})

// ── GET /api/admin/recordings/disk — 디스크 사용량 ──────────
app.get('/api/admin/recordings/disk', adminAuth, (req, res) => {
  const disk = getRecordingsDiskUsage()
  const WARN_MB = parseInt(process.env.REC_DISK_WARN_MB || '10240') // 기본 10GB
  res.json({ ...disk, warnMb: WARN_MB, isWarn: disk.bytes / 1024 / 1024 > WARN_MB })
})

// ── PUT /api/admin/recordings/:id/expires — 만료일 수정 ──────
app.put('/api/admin/recordings/:id/expires', adminAuth, async (req, res) => {
  try {
    const { expiresAt } = req.body
    if (!expiresAt) return res.status(400).json({ error: 'expiresAt 필요' })
    await query(`UPDATE recordings SET expires_at=$1 WHERE id=$2`, [expiresAt, req.params.id])
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: '수정 실패' })
  }
})

// ── GET /api/admin/recordings/:id/download — 관리자 복호화 다운로드 ──
app.get('/api/admin/recordings/:id/download', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(`SELECT * FROM recordings WHERE id=$1`, [req.params.id])
    if (!rows.length) return res.status(404).json({ error: '녹취 없음' })
    const rec = rows[0]
    if (!fs.existsSync(rec.file_path)) return res.status(404).json({ error: '파일 없음' })

    await query(
      `INSERT INTO recording_access_log (recording_id, user_id, action) VALUES ($1,$2,'admin-download')`,
      [rec.id, req.user.id]
    ).catch(() => {})

    // .wav.enc → 복호화 후 원본 .wav 파일명으로 다운로드
    const origName    = rec.file_name.replace(/\.enc$/, '')
    const ext         = path.extname(origName).toLowerCase()
    const contentType = ext === '.wav' ? 'audio/wav'
      : ext === '.mp4' ? 'video/mp4'
      : ext === '.ogg' ? 'audio/ogg'
      : 'audio/webm'
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(origName)}`)
    res.setHeader('Content-Type', contentType)
    if (rec.encrypted) {
      decryptRecordingStream(rec.file_path, res)  // AES-256-GCM 복호화 스트리밍
    } else {
      res.sendFile(path.resolve(rec.file_path))
    }
  } catch (e) {
    log.error('[admin/recordings/download]', e)
    res.status(500).json({ error: '다운로드 실패' })
  }
})

// ── DELETE /api/admin/recordings/:id — 관리자 삭제 ───────────
app.delete('/api/admin/recordings/:id', adminAuth, async (req, res) => {
  try {
    const { rows } = await query(`SELECT * FROM recordings WHERE id=$1`, [req.params.id])
    if (!rows.length) return res.status(404).json({ error: '녹취 없음' })
    const rec = rows[0]
    if (rec.file_path && fs.existsSync(rec.file_path)) fs.unlinkSync(rec.file_path)
    await query(`DELETE FROM recordings WHERE id=$1`, [rec.id])
    log.debug(`[admin/recordings] 삭제: id=${rec.id} by admin=${req.user.id}`)
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: '삭제 실패' })
  }
})

// ── GET /api/recordings/my — 사용자 본인 녹취 목록 ───────────
app.get('/api/recordings/my', auth, async (req, res) => {
  try {
    const userId = req.user.id
    const { rows } = await query(
      `SELECT r.id, r.room_id AS "roomId", r.file_name AS "fileName",
              r.file_size AS "fileSize", r.duration_sec AS "durationSec",
              r.participants, r.started_at AS "startedAt",
              r.created_at AS "createdAt", r.expires_at AS "expiresAt",
              rm.name AS "roomName"
       FROM recordings r
       LEFT JOIN rooms rm ON rm.id = r.room_id
       WHERE r.recorded_by=$1 OR r.participants @> $2::jsonb
       ORDER BY r.created_at DESC LIMIT 100`,
      [userId, JSON.stringify([{ id: userId }])]
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ error: '조회 실패' })
  }
})

// ── 전역 에러 핸들러 ─────────────────────────────────────────
// [FIX 2026-03-20] 처리되지 않은 에러를 JSON으로 응답 (HTML 페이지 방지)
app.use((err, req, res, next) => {
  log.error('[server error]', err)
  if (res.headersSent) return next(err)
  const status = err.status || err.statusCode || 500
  res.status(status).json({ error: err.message || '서버 오류' })
})
// ══════════════════════════════════════════════════════════════
// ── 강의모드 녹취 파일 공유 링크 ─────────────────────────────
// ══════════════════════════════════════════════════════════════


// POST /api/recordings/notify-saved — 개인 녹취 저장 완료 → 내 채팅창 시스템 버블
// 강의모드가 아닌 음성/영상통화에서 녹취 완료 시 녹취한 본인 채팅창에만 알림
app.post('/api/recordings/notify-saved', auth, async (req, res) => {
  const { roomId, recordingId, fileName } = req.body
  if (!roomId) return res.status(400).json({ error: 'roomId 필수' })

  try {
    const senderName = req.user.username || req.user.displayName || '녹취'
    const content = JSON.stringify({
      type: 'rec_saved',
      fileName: fileName || '녹취파일',
      recordingId,
      savedBy: senderName,
    })

    // 나에게만 보이는 시스템 메시지 — 채팅창에 "녹취 저장 완료" 버블
    const { rows } = await query(
      `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content, created_at)
       VALUES ($1, $2, $3, 'rec_saved', $4::text, NOW())
       RETURNING id, room_id, sender_id,
                 sender_name AS "senderName",
                 msg_type AS "type", msg_type,
                 content, created_at`,
      [roomId, req.user.id, senderName, content]
    )
    if (rows.length) {
      // 나에게만 전송 (broadcast 아닌 sendToUser)
      await sendToUser(req.user.id, {
        type: 'message',
        message: { ...rows[0], type: 'rec_saved', msg_type: 'rec_saved' }
      })
    }
    res.json({ ok: true })
  } catch (e) {
    log.error('[recordings/notify-saved]', e)
    res.status(500).json({ error: '알림 전송 실패' })
  }
})

// POST /api/recordings/:id/share — 공유 토큰 생성 + 참가자 채팅에 버블 전송
app.post('/api/recordings/:id/share', auth, async (req, res) => {
  const { id } = req.params
  const { expireDays, roomId, participantIds, ownerOnly } = req.body
  const userId = req.user.id

  try {
    // 녹취 파일 존재 + 권한 확인
    const { rows: recs } = await query(
      `SELECT id, file_name, file_path, room_id, recorded_by, duration_sec
       FROM recordings WHERE id=$1`,
      [id]
    )
    if (!recs.length) return res.status(404).json({ error: '녹취 파일 없음' })
    const rec = recs[0]
    if (rec.recorded_by !== userId)
      return res.status(403).json({ error: '방장만 공유 가능합니다' })

    // 토큰 생성
    const token = require('crypto').randomBytes(32).toString('hex')
    const expiresAt = expireDays
      ? new Date(Date.now() + expireDays * 86400 * 1000).toISOString()
      : null

    await query(
      `INSERT INTO rec_share_tokens (token, recording_id, room_id, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [token, id, roomId || rec.room_id, userId, expiresAt]
    )

    const downloadUrl = `/api/rec/download/${token}`
    const durationMin = rec.duration_sec ? Math.ceil(rec.duration_sec / 60) : null

    // [FIX2] ownerOnly: 본인 call_record 최신 메시지에 downloadUrl 주입 → 대화창 재오픈 시도 유지
    if (ownerOnly) {
      const targetRoomId2 = roomId || rec.room_id
      const directDownloadUrl = `/talk/api/recordings/${id}/download`
      const { rows: lastCallRec } = await query(
        `SELECT m.id, m.content, m.channel_id
         FROM messages m
         WHERE m.room_id=$1 AND m.msg_type='call_record' AND m.sender_id=$2
           AND (m.content::jsonb->>'status' IN ('calling','connected','ended'))
         ORDER BY m.created_at DESC LIMIT 1`,
        [targetRoomId2, userId]
      )
      if (lastCallRec.length) {
        let crData = {}
        try { crData = JSON.parse(lastCallRec[0].content || '{}') } catch {}
        const updatedContent = JSON.stringify({
          ...crData,
          downloadUrl: directDownloadUrl,
          fileName: rec.file_name.replace(/\.enc$/, '')
        })
        await query(`UPDATE messages SET content=$1 WHERE id=$2`, [updatedContent, lastCallRec[0].id])
        // [call_channels] recording_id 업데이트
        const channelId = crData.channelId || lastCallRec[0].channel_id
        if (channelId) {
          await query(`UPDATE call_channels SET recording_id=$1 WHERE id=$2`, [id, channelId])
        }
        // [FIX] ownerOnly: 녹취한 본인(userId)에게만 call_channel_update 전달
        // broadcast하면 상대방도 downloadUrl을 받아 다운로드 아이콘이 표시되는 버그
        const { rows: updMsg } = await query(
          `SELECT id, room_id AS "roomId", sender_id AS "senderId", sender_name AS "senderName",
                  msg_type AS type, msg_type, content, channel_id AS "channelId", created_at AS "createdAt"
           FROM messages WHERE id=$1`, [lastCallRec[0].id]
        )
        if (updMsg[0]) {
          // 본인 WS에만 전달
          wss.clients.forEach(c => {
            if (c.readyState !== WebSocket.OPEN) return
            const s = sessions.get(c)
            if (s && s.userId === userId) {
              c.send(JSON.stringify({ type: 'call_channel_update', message: { ...updMsg[0], channelId }, channelId }))
            }
          })
        }
        log.info(`[share/ownerOnly] call_record downloadUrl 업데이트 id=${lastCallRec[0].id} → 본인(${userId})에게만 전달`)
      }
      return res.json({ ok: true, downloadUrl: directDownloadUrl, ownerOnly: true })
    }

    // 참가자 채팅창에 rec_share 메시지 전송
    const targetRoomId = roomId || rec.room_id
    if (targetRoomId) {
      const senderName = req.user.username || req.user.displayName || '방장'
      const shareMsg = await query(
        `INSERT INTO messages (room_id, sender_id, sender_name, msg_type, content, created_at)
         VALUES ($1, $2, $3, 'rec_share', $4::text, NOW())
         RETURNING id, room_id, sender_id,
                   sender_name AS "senderName",
                   msg_type AS "type",
                   msg_type,
                   content, created_at`,
        [
          targetRoomId,
          userId,
          senderName,
          JSON.stringify({
            token,
            fileName: rec.file_name,
            durationMin,
            expireDays,
            downloadUrl,
            sharedBy: senderName,
          })
        ]
      )
      if (shareMsg.rows.length) {
        // type 필드 확보 — ChatFloatingWindow isRecShare 판별에 필요
        const msgRow = {
          ...shareMsg.rows[0],
          type: 'rec_share',
          msg_type: 'rec_share',
        }
        await broadcast(targetRoomId, { type: 'message', message: msgRow })
      }
    }

    res.json({ token, downloadUrl, expiresAt })
  } catch (e) {
    log.error('[rec/share]', e)
    res.status(500).json({ error: '공유 링크 생성 실패' })
  }
})

// GET /api/rec/download/:token — 토큰 검증 후 파일 다운로드
app.get('/api/rec/download/:token', auth, async (req, res) => {
  const { token } = req.params
  try {
    const { rows } = await query(
      `SELECT t.recording_id, t.expires_at,
              r.file_path, r.file_name, r.encrypted
       FROM rec_share_tokens t
       JOIN recordings r ON r.id = t.recording_id
       WHERE t.token = $1`,
      [token]
    )
    if (!rows.length) return res.status(404).json({ error: '유효하지 않은 링크' })

    const row = rows[0]
    if (row.expires_at && new Date(row.expires_at) < new Date())
      return res.status(410).json({ error: '링크가 만료됐습니다' })

    const fullPath = row.file_path && (
      require('path').isAbsolute(row.file_path)
        ? row.file_path
        : require('path').join(__dirname, row.file_path)
    )
    if (!fullPath || !fs.existsSync(fullPath))
      return res.status(404).json({ error: '파일이 서버에 없습니다' })

    const fileName = encodeURIComponent(row.file_name || '녹취파일.webm')
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${fileName}`)
    res.setHeader('Content-Type', 'audio/webm')
    fs.createReadStream(fullPath).pipe(res)
  } catch (e) {
    log.error('[rec/download]', e)
    res.status(500).json({ error: '다운로드 실패' })
  }
})