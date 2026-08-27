// ============================================================================
//  server VoIP 통화 푸시 — iOS PushKit 발송 (AppDelegate 키와 정렬)
//  ※ 지난 세션에서 subscribe-voip 라우트 / sendCallPush(Android) 는 이미 추가됨.
//    이 파일은 "iOS VoIP 발송 페이로드를 AppDelegate 가 읽는 키와 맞추는" 정렬본 +
//    누락 시 추가용 참조. 기존 server_work.js 와 reconcile 해서 적용하세요.
//  의존성:  npm i @parse/node-apn
// ============================================================================

const apn = require('@parse/node-apn')

// ── (1) APNs VoIP Provider 초기화 (firebase-admin 은 VoIP 불가 → node-apn 사용) ──
//   env:  APNS_KEY_PATH(.p8), APNS_KEY_ID, APNS_TEAM_ID, APNS_PRODUCTION('1'|'0')
let apnVoip = null
if (process.env.APNS_KEY_PATH && process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID) {
  try {
    apnVoip = new apn.Provider({
      token: {
        key:    process.env.APNS_KEY_PATH,     // 예: ./AuthKey_7FPFB72Q8A.p8
        keyId:  process.env.APNS_KEY_ID,       // 7FPFB72Q8A
        teamId: process.env.APNS_TEAM_ID,      // 3P4MW5FQGP
      },
      production: process.env.APNS_PRODUCTION === '1',  // TestFlight/스토어=1, 개발=0
    })
    log.info('[apns-voip] init ok (production=' + (process.env.APNS_PRODUCTION === '1') + ')')
  } catch (e) {
    log.error('[apns-voip] 초기화 실패 — iOS VoIP 통화수신 비활성:', e.message)
  }
} else {
  log.warn('[apns-voip] APNS_* 미설정 — iOS VoIP 통화수신 비활성화')
}

const APNS_VOIP_TOPIC = (process.env.APNS_BUNDLE_ID || 'com.kfs.assettalk.app') + '.voip'

// ── (2) iOS VoIP 통화 푸시 발송 ──────────────────────────────────────────────
//   ★ 페이로드 키는 AppDelegate.didReceiveIncomingPushWith 와 1:1 정렬:
//      id, nameCaller, handle, isVideo  +  extra용 roomId/callType/callerId/callerName
//   ★ id 는 Android/Flutter 와 동일한 callIdForRoom(roomId) (CallKit 은 UUID 필수)
async function sendCallPushIOS(userId, { roomId, callerId, callerName, callType }) {
  if (!apnVoip) return
  const { rows } = await query(
    `SELECT token FROM push_tokens WHERE user_id=$1 AND platform='ios_voip'`, [userId])
  if (!rows.length) return

  const isVideo = callType === 'video'
  const note = new apn.Notification()
  note.pushType = 'voip'                 // apns-push-type: voip
  note.topic    = APNS_VOIP_TOPIC        // com.kfs.assettalk.app.voip
  note.priority = 10
  note.payload  = {
    // ★ AppDelegate.didReceiveIncomingPushWith 가 읽는 키와 1:1 (callId 임에 주의 — id 아님)
    callId:     callIdForRoom(roomId),   // = Flutter callIdForRoom (UUID v5, 필수)
    callerName: String(callerName || ''),
    roomId:     String(roomId),
    callType:   String(callType || 'voice'),
    callerId:   String(callerId || ''),
  }

  const res = await apnVoip.send(note, rows.map(r => r.token))
  if (res.failed?.length) {
    log.warn('[apns-voip] 일부 실패:', JSON.stringify(res.failed.map(f => f.response || f.error)))
  }
}

// ── (3) call_invite 푸시 블록 — 플랫폼별 분기 (예시) ───────────────────────────
//   수신 대상 멤버별로 플랫폼에 맞게 발송. Android data-only / iOS VoIP / Web 일반.
//   (이미 분기 코드가 있으면 iOS 분기에서 sendCallPushIOS 만 위 정렬본으로 교체)
async function dispatchCallInvite(targetUserId, payload /* {roomId,callerId,callerName,callType,isGroup} */) {
  const { rows } = await query(
    `SELECT DISTINCT platform FROM push_tokens WHERE user_id=$1`, [targetUserId])
  const platforms = rows.map(r => r.platform)

  if (platforms.includes('android')) await sendCallPushAndroid(targetUserId, payload) // 기존 data-only
  if (platforms.includes('ios_voip')) await sendCallPushIOS(targetUserId, payload)
  // web 등은 기존 sendPush(일반 알림) 유지
}

module.exports = { sendCallPushIOS, dispatchCallInvite }   // 구조에 맞게 인라인/병합
