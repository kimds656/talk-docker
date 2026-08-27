// 경로: client/src/utils/livekit.js
// 역할: LiveKit 클라이언트 공통 헬퍼 (최종본 + 화면공유 지원)
//   - 토큰 발급 (서버 /livekit-token API 호출)
//   - Room 생성/연결/종료
//   - 이벤트 어댑터 (LiveKit 이벤트 → 콜백)
//   - 미디어 제어 / 장치 변경 / 트랙 추출 / 녹음 스트림 합성
//   - 화면공유 트랙 source 구분 (Camera / ScreenShare / ScreenShareAudio)
//   - Feature Flag (점진 전환용)
//
// 사용처:
//   - VoiceCallOverlay.livekit.jsx
//   - VideoCallInline.livekit.jsx
//   - VideoCallModal.livekit.jsx (예정 — 강의모드 + 화면공유)

import {
  Room,
  RoomEvent,
  Track,
  ConnectionState,
  RemoteTrack,
  createLocalAudioTrack,
  createLocalVideoTrack,
} from 'livekit-client'
import { livekitAPI } from '../api'

// ── 토큰 발급 ────────────────────────────────────────
/**
 * 서버 /api/rooms/:roomId/livekit-token 호출
 * @param {string} roomId
 * @returns {Promise<{token, wsUrl, roomName, canRecord}>}
 */
// [NEW 2026-06-25] 기기 식별자 — 계정당 1세션(뺏기) 정책에서 '같은 기기' 판별용. localStorage 영속.
export function getDeviceId() {
  try {
    let id = localStorage.getItem('at_device_id')
    if (!id) {
      id = 'web-' + ((window.crypto && crypto.randomUUID) ? crypto.randomUUID()
                      : (Date.now() + '-' + Math.random().toString(36).slice(2)))
      localStorage.setItem('at_device_id', id)
    }
    return id
  } catch { return 'web-unknown' }
}

export async function fetchLivekitToken(roomId, mode) {
  return await livekitAPI.getToken(roomId, { deviceId: getDeviceId(), mode: mode || null })
}

// ── Room 생성 + 연결 ─────────────────────────────────
/**
 * LiveKit Room 생성 + 연결 + 로컬 미디어 발행
 *
 * 콜백 — 모두 선택적:
 *   onParticipantConnected    (participant)                           — 참가자 입장
 *   onParticipantDisconnected (participant)                           — 참가자 퇴장
 *   onParticipantsChanged     (remoteParticipantsMap)                 — 참가자 목록 변경
 *   onTrackSubscribed         (track, participant, publication?)      — 원격 트랙 수신
 *                              ★ publication 은 3rd arg (선택) — track.source 식별 시 사용
 *                                Camera          ↔ publication.source === Track.Source.Camera
 *                                ScreenShare     ↔ publication.source === Track.Source.ScreenShare
 *                                ScreenShareAudio↔ publication.source === Track.Source.ScreenShareAudio
 *   onTrackUnsubscribed       (track, participant, publication?)      — 원격 트랙 해제
 *   onActiveSpeakersChanged   (speakersArray)                         — 발화자 변경
 *   onParticipantMuteChanged  (participant, pub, muted)               — 원격 참가자 mute/unmute
 *   onConnectionStateChanged  (state)                                 — 'connecting'/'connected'/...
 *   onDisconnected            (reason)                                — 연결 종료
 *
 * @param {object} params
 * @returns {Promise<Room>}
 */
export async function joinLivekitRoom({
  roomId,
  audio = true,
  video = false,
  publishVideo,   // [NEW 2026-06-28] 입장 시 카메라 발행 여부. 미지정 시 video 값 따름(하위호환).
                  //   video=true(시뮬캐스트 설정 유지) + publishVideo=false → 카메라 OFF로 입장.
  micDeviceId,
  cameraDeviceId,
  onParticipantConnected,
  onParticipantDisconnected,
  onParticipantsChanged,
  onTrackSubscribed,
  onTrackUnsubscribed,
  onActiveSpeakersChanged,
  onParticipantMuteChanged,
  onConnectionStateChanged,
  onDisconnected,
}) {
  // 1) 토큰 발급
  const { token, wsUrl } = await fetchLivekitToken(roomId)
  if (!token || !wsUrl) {
    throw new Error('LiveKit 토큰 발급 실패')
  }

  // 2) Room 인스턴스 생성
  const room = new Room({
    adaptiveStream: true,        // 네트워크에 따라 자동 품질 조절
    dynacast:       true,        // 미사용 트랙 자동 비활성화
    // [CHANGE 2026-06-28] 캡처 해상도 720p 명시 (기본값 의존 제거, Flutter 와 동일 기준).
    videoCaptureDefaults: video ? {
      resolution: { width: 1280, height: 720, frameRate: 30 },
    } : undefined,
    publishDefaults: {
      // [CHANGE 2026-06-28] 화질 상향 — 상위 720p 레이어 추가 + 비트레이트 상향.
      //   기존 최상위가 360p/500kbps 라 화질 부족 → 720p/1.7Mbps 추가.
      //   3계층 simulcast(180p·360p·720p): 망 상황에 따라 자동 선택(adaptiveStream).
      videoSimulcastLayers: video ? [
        { width: 320,  height: 180, encoding: { maxBitrate: 200_000,   maxFramerate: 15 } },
        { width: 640,  height: 360, encoding: { maxBitrate: 700_000,   maxFramerate: 30 } },
        { width: 1280, height: 720, encoding: { maxBitrate: 1_700_000, maxFramerate: 30 } },
      ] : [],
    },
  })

  // 3) 이벤트 핸들러
  room
    .on(RoomEvent.ParticipantConnected, (p) => {
      onParticipantConnected?.(p)
      onParticipantsChanged?.(room.remoteParticipants)
    })
    .on(RoomEvent.ParticipantDisconnected, (p) => {
      onParticipantDisconnected?.(p)
      onParticipantsChanged?.(room.remoteParticipants)
    })
    // ★ 변경 — publication 을 3rd arg 로 전달 (후방 호환: 기존 (t,p) 시그니처 유지)
    .on(RoomEvent.TrackSubscribed,   (t, pub, p) => onTrackSubscribed?.(t, p, pub))
    .on(RoomEvent.TrackUnsubscribed, (t, pub, p) => onTrackUnsubscribed?.(t, p, pub))
    .on(RoomEvent.ActiveSpeakersChanged, (speakers) => onActiveSpeakersChanged?.(speakers))
    .on(RoomEvent.TrackMuted,   (pub, p) => onParticipantMuteChanged?.(p, pub, true))
    .on(RoomEvent.TrackUnmuted, (pub, p) => onParticipantMuteChanged?.(p, pub, false))
    .on(RoomEvent.ConnectionStateChanged, (state) => onConnectionStateChanged?.(state))
    .on(RoomEvent.Disconnected, (reason) => onDisconnected?.(reason))

  // 4) 룸 접속
  // [FIX 2026-06-21] split-horizon(내부 443 / 외부 50443) 대응
  //   서버가 내려준 wsUrl 의 host:port 는 프록시 'Host' 헤더($host)에 의존해
  //   포트가 누락/오인될 수 있다(외부 50443 → 443 으로 잘못 전달되어 도달 불가).
  //   브라우저는 자신이 실제 로드된 origin 을 정확히 알므로, wsUrl 의 경로(/livekit)만
  //   유지하고 host 는 현재 origin 으로 교체 → 내부는 443, 외부는 50443 으로 각자 연결.
  //   ※ 모바일(Flutter)은 이 코드와 무관 — 서버 wsUrl(50443)을 그대로 사용.
  let connectUrl = wsUrl
  try {
    if (typeof window !== 'undefined' && window.location) {
      const u = new URL(wsUrl)
      const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      connectUrl = `${scheme}//${window.location.host}${u.pathname}${u.search}`
    }
  } catch (e) {
    console.warn('[joinLivekitRoom] wsUrl origin 재작성 실패, 서버값 사용:', e?.message)
  }
  // [배포확인용 마커] 콘솔에 이 줄이 보이면 새 빌드가 적용된 것. 안 보이면 옛 번들(캐시/재빌드 안 됨).
  console.log('%c[livekit] connect v2026-06-28 — wsTimeout 25s / retries 3', 'color:#0a0', { connectUrl })
  // [FIX 2026-06-28] 외부망(고지연) 발신자의 signal WS 가 핸드셰이크 타임아웃으로
  //   'could not establish signal connection: Abort handler called' 로 끊기던 문제.
  //   내부망은 빨라서 성공하고 외부만 실패(비대칭) → 타임아웃 연장 + 자동 재시도로 견고화.
  await room.connect(connectUrl, token, {
    websocketTimeout:      25_000,
    peerConnectionTimeout: 25_000,
    maxRetries:            3,
  })

  // [FIX 2026-06-13] 늦게 입장한 쪽이 '연결 중'에서 멈추는 문제.
  //   RoomEvent.ParticipantConnected / TrackSubscribed 는 "나보다 나중에 들어온"
  //   참가자·트랙에만 발생한다. 발신자가 call_accept 를 받고 뒤늦게 connect 하면
  //   이미 방에 있던 상대(먼저 입장한 수신자)에 대한 이벤트가 절대 오지 않아
  //   onParticipantConnected 가 호출되지 않고 오버레이가 계속 '연결 중' 으로 남는다.
  //   → connect 직후 현재 remoteParticipants 를 한 번 훑어 콜백을 수동 트리거.
  if (room.remoteParticipants.size > 0) {
    room.remoteParticipants.forEach((p) => {
      onParticipantConnected?.(p)
      p.trackPublications.forEach((pub) => {
        if (pub.track) onTrackSubscribed?.(pub.track, p, pub)
      })
    })
    onParticipantsChanged?.(room.remoteParticipants)
  }

  // 5) 로컬 미디어 발행
  //   [v3 2026-05-07] NotFoundError 내성 강화
  //     기존: 마이크/카메라 enable 실패 시 throw → join 자체가 실패
  //     수정: 각 디바이스 enable 을 try-catch 로 감싸서 한쪽 실패해도 통화 진행
  //   에러 케이스:
  //     NotFoundError    → PC 에 디바이스 없음 (카메라/마이크 미장착)
  //     NotAllowedError  → 브라우저/OS 권한 거부
  //     NotReadableError → 디바이스 점유 중 (다른 앱 사용)
  //   동작:
  //     - 마이크 실패해도 카메라는 계속 시도
  //     - 둘 다 실패해도 room 은 유지 → 수신 전용 모드 + 화면공유 가능
  if (audio) {
    try {
      if (micDeviceId) {
        const t = await createLocalAudioTrack({ deviceId: micDeviceId })
        await room.localParticipant.publishTrack(t)
      } else {
        await room.localParticipant.setMicrophoneEnabled(true)
      }
    } catch (e) {
      console.warn('[joinLivekitRoom] 마이크 enable 실패 (수신 전용으로 계속):', e.name, '-', e.message)
    }
  }
  // [CHANGE 2026-06-28] 카메라 발행 = publishVideo 기준 (미지정 시 video 따름).
  //   초기 카메라 OFF(음성만) 입장: video=true(시뮬캐스트 유지) + publishVideo=false.
  const _publishVideo = (publishVideo === undefined) ? video : publishVideo;
  if (video && _publishVideo) {
    try {
      if (cameraDeviceId) {
        const t = await createLocalVideoTrack({ deviceId: cameraDeviceId })
        await room.localParticipant.publishTrack(t)
      } else {
        await room.localParticipant.setCameraEnabled(true)
      }
    } catch (e) {
      console.warn('[joinLivekitRoom] 카메라 enable 실패 (수신 전용으로 계속):', e.name, '-', e.message)
    }
  }

  return room
}

// ── Room 안전 종료 ────────────────────────────────────
export async function leaveLivekitRoom(room) {
  if (!room) return
  try {
    if (room.state !== ConnectionState.Disconnected) {
      await room.disconnect()
    }
  } catch (e) {
    console.warn('[livekit] disconnect error:', e?.message)
  }
}

// ── 미디어 제어 ──────────────────────────────────────
export async function setMicEnabled(room, on) {
  if (!room?.localParticipant) return
  await room.localParticipant.setMicrophoneEnabled(on)
}

export async function setCameraEnabled(room, on) {
  if (!room?.localParticipant) return
  await room.localParticipant.setCameraEnabled(on)
}

/**
 * 화면공유 ON/OFF
 * @param {Room} room
 * @param {boolean} on
 * @param {object} [options] — { audio:true } 시 화면공유 + 시스템 오디오
 */
export async function setScreenShareEnabled(room, on, options) {
  if (!room?.localParticipant) return
  await room.localParticipant.setScreenShareEnabled(on, options)
}

// ── 장치 변경 (통화 중) ──────────────────────────────
export async function switchMicDevice(room, deviceId) {
  if (!room) return
  await room.switchActiveDevice('audioinput', deviceId)
}

export async function switchCameraDevice(room, deviceId) {
  if (!room) return
  await room.switchActiveDevice('videoinput', deviceId)
}

export async function switchSpeakerDevice(room, deviceId) {
  if (!room) return
  await room.switchActiveDevice('audiooutput', deviceId)
}

// ── 트랙 → MediaStream 변환 ──────────────────────────
export function trackToStream(track) {
  if (!track?.mediaStreamTrack) return null
  return new MediaStream([track.mediaStreamTrack])
}

/**
 * 로컬 참가자의 audio MediaStreamTrack 추출 (녹음용)
 * @param {Room} room
 * @returns {MediaStream|null}
 */
export function getLocalAudioStream(room) {
  if (!room?.localParticipant) return null
  const tracks = []
  room.localParticipant.audioTrackPublications.forEach(pub => {
    if (pub.track?.mediaStreamTrack) tracks.push(pub.track.mediaStreamTrack)
  })
  return tracks.length ? new MediaStream(tracks) : null
}

// ── 참가자 트랙 / 상태 ────────────────────────────────
/**
 * 참가자의 발행 트랙들을 source 별로 반환
 *
 * ★ 변경 — Track.Kind 가 아닌 Track.Source 로 분리:
 *   - audio:            마이크 오디오 (Source.Microphone)
 *   - video:            카메라 비디오 (Source.Camera)
 *   - screenShare:      화면공유 비디오 (Source.ScreenShare)
 *   - screenShareAudio: 화면공유 오디오 (Source.ScreenShareAudio)
 *
 * 후방 호환: 기존 .audio / .video 의미는 그대로 (마이크 / 카메라)
 */
export function getParticipantTracks(participant) {
  const tracks = {
    audio:            null,
    video:            null,
    screenShare:      null,
    screenShareAudio: null,
  }
  if (!participant) return tracks
  participant.trackPublications.forEach(pub => {
    if (!pub.track || !(pub.track instanceof RemoteTrack)) return
    if      (pub.source === Track.Source.Microphone)        tracks.audio            = pub.track
    else if (pub.source === Track.Source.Camera)            tracks.video            = pub.track
    else if (pub.source === Track.Source.ScreenShare)       tracks.screenShare      = pub.track
    else if (pub.source === Track.Source.ScreenShareAudio)  tracks.screenShareAudio = pub.track
  })
  return tracks
}

export function isParticipantSpeaking(participant) {
  return participant?.isSpeaking ?? false
}

export function isParticipantMuted(participant) {
  if (!participant) return false
  let muted = true
  participant.audioTrackPublications.forEach(pub => { muted = pub.isMuted })
  return muted
}

/**
 * ★ 신규 — 참가자가 현재 화면공유 중인지 확인
 * Local 또는 Remote 참가자 모두 지원
 */
export function isParticipantSharing(participant) {
  if (!participant) return false
  let sharing = false
  participant.trackPublications.forEach(pub => {
    if (pub.source === Track.Source.ScreenShare && pub.track && !pub.isMuted) {
      sharing = true
    }
  })
  return sharing
}

/**
 * ★ 신규 — 현재 화면공유 중인 참가자의 identity 반환
 * Local 우선 → Remote 참가자 순으로 검사
 * @param {Room} room
 * @returns {string|null}
 */
export function getActiveScreenSharerId(room) {
  if (!room) return null
  // Local 우선
  if (isParticipantSharing(room.localParticipant)) {
    return room.localParticipant.identity
  }
  // Remote 참가자 검사
  let result = null
  room.remoteParticipants.forEach(p => {
    if (result) return
    if (isParticipantSharing(p)) result = p.identity
  })
  return result
}

// ── 녹음용 합성 스트림 ────────────────────────────────
/**
 * 통화 중 녹음을 위해 로컬+원격 오디오 트랙들을 하나의 MediaStream으로 묶음
 * 단순 합성 — 진행 중 추가되는 참가자는 포함 안 됨 (실시간 믹싱은 컴포넌트에서 처리)
 *
 * @param {Room} room
 * @returns {MediaStream}
 */
export function createRecordingStream(room) {
  const stream = new MediaStream()
  if (!room) return stream

  // 로컬 오디오
  room.localParticipant.audioTrackPublications.forEach(pub => {
    if (pub.track?.mediaStreamTrack) {
      stream.addTrack(pub.track.mediaStreamTrack)
    }
  })

  // 원격 오디오
  room.remoteParticipants.forEach(p => {
    p.audioTrackPublications.forEach(pub => {
      if (pub.track?.mediaStreamTrack) {
        stream.addTrack(pub.track.mediaStreamTrack)
      }
    })
  })

  return stream
}

// ── Feature Flag (점진 전환용) ────────────────────────
/**
 * LiveKit 사용 여부
 *   localStorage.setItem('useLiveKit', '1')  → 활성
 *   localStorage.setItem('useLiveKit', '0')  → 비활성 (기본)
 */
export function isLiveKitEnabled() {
  try {
    return localStorage.getItem('useLiveKit') === '1'
  } catch {
    return false
  }
}
