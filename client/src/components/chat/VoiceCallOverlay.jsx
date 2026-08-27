// 경로: client/src/components/chat/VoiceCallOverlay.livekit.jsx
// 기능: VoiceCallOverlay 의 LiveKit 버전 (Phase A1 — 최종본)
//
// 원본 VoiceCallOverlay.jsx 와의 변경점:
//
//  [제거 — WebRTC P2P 엔진]
//    - ICE_SERVERS 상수
//    - useLocalVAD 훅 (Web AudioContext VAD)
//    - peers, pendingIce, localStream(getUserMedia), rawMicStream, gainNode, audioCtx 모든 ref
//    - createPeer 콜백
//    - signal({ event:'offer'/'answer'/'ice'/'join'/'speaking_start'/'speaking_stop'/'mute_state' })
//    - handleWsMessage 의 RTC 케이스 (offer/answer/ice/join/speaking_*/mute_state/leave)
//
//  [추가 — LiveKit]
//    - lkRoomRef: LiveKit Room 인스턴스
//    - joinLivekitRoom() 마운트 시 입장
//    - leaveLivekitRoom() 종료 시 퇴장
//    - RoomEvent → state(remoteStreams/activeSpeaker/mute) 매핑
//    - room.switchActiveDevice() 마이크/스피커 변경
//    - room.localParticipant.setMicrophoneEnabled() 음소거
//
//  [유지 — 100%]
//    - 모든 UI / UX (헤더, 참가자바, speaker/grid 뷰, 컨트롤바, 종료오버레이, 장치패널, 녹음진행바, 모바일 볼륨)
//    - WS 앱레벨 이벤트 (call_reject / peer_offline / no_answer / switch_to_video / end_all)
//    - signal({ event:'invite_cancelled' / 'leave' / 'switch_to_video' }) — 서버 bookkeeping
//    - 녹음 (toggleRecording) — remoteStreams + localStream 기반, 그대로 동작
//    - props 인터페이스 (room, user, ws, ringtone, open, onMinimize, onClose, onCallEnding,
//                      onSwitchVideo, onRetry, minimized, elapsed, fmtElapsed, onCallRecord)

import { useEffect, useRef, useState, useCallback } from 'react'
import useStore from '../../store/useStore'
import { avatarBaseColor } from '../ui/Avatar'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import {
  joinLivekitRoom,
  leaveLivekitRoom,
  setMicEnabled,
  setCameraEnabled,         // [FIX 2026-05-08 v6] 영상 토글
  switchMicDevice,
  switchSpeakerDevice,
  trackToStream,
  getLocalAudioStream,
  isParticipantMuted,
  getParticipantTracks,
} from '../../utils/livekit'
// [FIX 2026-05-08 v6] 영상 토글 아이콘 — 음성↔영상 양방향
import { Video, VideoOff } from 'lucide-react'

const MAX_PARTICIPANTS = 6
const VC_PAL = ['#0f766e','#1e40af','#4c1d95','#065f46','#7c2d12','#1e3a5f','#92400e']
const tileColor = (id) => avatarBaseColor({ id })  // [UNIFY 2026-07-05] 전역 아바타 색 통일
const initial   = (n) => (n||'?').charAt(0).toUpperCase()

// RemoteAudio — 원격 참가자 오디오 재생 (audioElemsRef 자동 등록)
function RemoteAudio({ stream, audioElemsRef, speakerVol, activeSpeakerId }) {
  const ref = useRef(null)

  // stream 변경 시 srcObject 업데이트
  useEffect(() => {
    if (ref.current && stream) ref.current.srcObject = stream
  }, [stream])

  // 볼륨 동기화
  useEffect(() => {
    if (ref.current) ref.current.volume = (speakerVol ?? 80) / 100
  }, [speakerVol])

  // 스피커 장치 동기화
  useEffect(() => {
    if (!activeSpeakerId || !ref.current?.setSinkId) return
    ref.current.setSinkId(activeSpeakerId).catch(() => {})
  }, [activeSpeakerId])

  // 마운트 시 audioElemsRef 등록 / 언마운트 시 해제
  useEffect(() => {
    const el = ref.current
    if (!el || !audioElemsRef) return
    audioElemsRef.current.push(el)
    return () => {
      audioElemsRef.current = audioElemsRef.current.filter(e => e !== el)
    }
  }, [audioElemsRef])

  return <audio ref={ref} autoPlay playsInline style={{ display:'none' }} />
}

export default function VoiceCallOverlay({
  room, user, ws,
  ringtone,
  open,
  onMinimize,
  onClose,
  onCallEnding,
  onSwitchVideo,
  onRetry,
  onOpenChat,          // 대화창 이동 콜백
  minimized = false,
  elapsed,
  fmtElapsed,
  onCallRecord,
  globalMode = false,
}) {
  const myId = user?.id || user?.username
  const { isMobile, isMobileOrTablet } = useBreakpoint()

  // ── 플로팅 팝업 드래그 (left/top + 클릭 오프셋 방식) ──────
  const W = 320, H = 440, W_MIN = 260, H_MIN = 48
  const initRight = 16, initBottom = 16
  const [pos, setPos] = useState(null) // null = 초기값(right/bottom 고정), 이후 left/top으로 전환
  const dragRef = useRef(null)
  const isDragging = useRef(false)
  const dragOffset = useRef({ x: 0, y: 0 }) // 창 내 클릭 지점 오프셋

  const onDragStart = (e) => {
    if (!globalMode) return
    e.preventDefault()
    const el = dragRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    // 클릭한 지점이 창 내 어느 위치인지 계산
    dragOffset.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    }
    isDragging.current = true
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'grabbing'
    const onMove = (ev) => {
      if (!isDragging.current) return
      const vw = window.innerWidth
      const vh = window.innerHeight
      const cw = minimized ? W_MIN : W
      const ch = minimized ? H_MIN : H
      const left = Math.min(vw - cw, Math.max(0, ev.clientX - dragOffset.current.x))
      const top  = Math.min(vh - ch, Math.max(0, ev.clientY - dragOffset.current.y))
      setPos({ left, top })
    }
    const onUp = () => {
      isDragging.current = false
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // ── 장치 상태 ─────────────────────────────────────────────
  const [devices,         setDevices]         = useState({ mics:[], speakers:[], cameras:[] })
  const [activeMicId,     setActiveMicId]     = useState('')
  const [activeSpeakerId, setActiveSpeakerId] = useState('')
  const [speakerVol,      setSpeakerVol]      = useState(80)
  const [devicePanel,     setDevicePanel]     = useState(null)
  const audioElemsRef = useRef([])

  // 장치 목록 조회
  useEffect(() => {
    const load = async () => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices()
        setDevices({
          mics:     list.filter(d => d.kind === 'audioinput'),
          speakers: list.filter(d => d.kind === 'audiooutput'),
          cameras:  list.filter(d => d.kind === 'videoinput'),
        })
      } catch {}
    }
    load()
    navigator.mediaDevices.addEventListener?.('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', load)
  }, [])

  // 마이크 장치 변경 — LiveKit switchActiveDevice
  const changeMic = async (deviceId) => {
    setActiveMicId(deviceId)
    try {
      await switchMicDevice(lkRoomRef.current, deviceId)
      // 로컬 스트림 ref 갱신 (녹음용)
      localStreamRef.current = getLocalAudioStream(lkRoomRef.current)
    } catch(e) { console.warn('[마이크 변경]', e) }
  }

  // 스피커 장치 변경 — LiveKit switchActiveDevice + setSinkId 백업
  const changeSpeaker = async (deviceId) => {
    setActiveSpeakerId(deviceId)
    try {
      await switchSpeakerDevice(lkRoomRef.current, deviceId)
    } catch {}
    // 등록된 오디오 엘리먼트에도 직접 적용 (방어적)
    for (const el of audioElemsRef.current) {
      if (el?.setSinkId) {
        try { await el.setSinkId(deviceId) } catch {}
      }
    }
  }

  const myName      = user?.username || user?.displayName || '나'
  const myAvatarUrl = user?.avatarUrl

  // ── LiveKit refs ──
  const lkRoomRef        = useRef(null)
  const localStreamRef   = useRef(null)   // 로컬 audio MediaStream (녹음용)
  const everConnectedRef = useRef(false)
  const hangupRef        = useRef(null)

  // ── 녹음 state ──
  const [recording,     setRecording]     = useState(false)
  const [recDuration,   setRecDuration]   = useState(0)
  const recDurationRef  = useRef(0)
  const [recUploadState, setRecUploadState] = useState(null)
  const recMediaRef     = useRef(null)
  const recChunksRef    = useRef([])
  const recAudioCtxRef  = useRef(null)
  const recDestRef      = useRef(null)
  const recTimerRef     = useRef(null)

  // ── State ──
  const [audioOn,       setAudioOn]       = useState(true)
  // [FIX 2026-05-08 v6] 영상 토글 — 음성통화 안에서 영상 켜기/끄기
  //   videoOn=true 일 때 LiveKit 카메라 publish, 화면 레이아웃 영상 모드로 전환
  const [videoOn,       setVideoOn]       = useState(false)
  // [FIX 2026-06-03] 로컬 카메라 MediaStream — publish 완료 후 직접 보관해 attach 타이밍 보장
  const [localVideoStream, setLocalVideoStream] = useState(null)
  // remote 영상 트랙 — { participantId: MediaStream } (audio remote 와 분리, video 만)
  const [remoteVideos,  setRemoteVideos]  = useState({})
  const [remoteStreams, setRemoteStreams] = useState({})    // { participantId: { stream, name, avatarUrl, muted } }

  // [FIX 2026-06-10] 발신자 '연결 중 → 통화 중' 전환 보강.
  //   onParticipantConnected 이벤트가 누락되거나(입장 레이스) 상대가 마이크 없이 들어와도
  //   LiveKit remoteParticipants 를 1초마다 동기화해 상대 입장을 확실히 감지 → remoteEntries>0
  //   으로 통화중 문구/시간 표시. (기존 항목은 보존, 누락분만 추가 — 퇴장 처리는 별도 핸들러)
  useEffect(() => {
    const id = setInterval(() => {
      const lk = lkRoomRef.current
      if (!lk?.remoteParticipants) return
      const present = []
      lk.remoteParticipants.forEach?.((p) => present.push(p))
      if (present.length === 0) return
      setRemoteStreams(prev => {
        let changed = false
        const next = { ...prev }
        present.forEach(p => {
          if (!next[p.identity]) {
            changed = true
            everConnectedRef.current = true
            next[p.identity] = {
              stream:    null,
              name:      p.name || '참가자',
              avatarUrl: null,
              muted:     isParticipantMuted(p),
            }
          }
        })
        return changed ? next : prev
      })
    }, 1000)
    return () => clearInterval(id)
  }, [])
  const [activeSpeaker, setActiveSpeaker] = useState(null)  // participant identity
  const [callWaiting,   setCallWaiting]   = useState(null)  // { name, callType }
  const preventLeaveRef = useRef(false)
  const pendingHangupRef = useRef(null)
  const [callEndState,  setCallEndState]  = useState(null)
  const [remoteEndCountdown, setRemoteEndCountdown] = useState(null)
  // [FIX 2026-05-10] 브라우저 발신 → 모바일 거절 시 auto-close stale closure 방지
  //   doClose 는 elapsed(매초 변경) 의존 → setInterval 안에서 stale. onCloseRef 로 항상 최신 onClose 참조
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  // signal — WS 앱 레벨 이벤트 송신용 (RTC 시그널링은 LiveKit 이 처리)
  const signal = useCallback((payload) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    ws.send(JSON.stringify({ type:'video_signal', roomId:room?.id, ...payload }))
  }, [ws, room?.id])

  // ── WS 메시지 핸들러 (앱 레벨만) ──
  const handleWsMessage = useCallback(async (e) => {
    let data; try { data = JSON.parse(e.data) } catch { return }
    if (data.type !== 'video_signal' || data.roomId !== room?.id) return
    const { event, from, fromName } = data

    switch (event) {
      // ── RTC 시그널링 (offer/answer/ice/join/speaking_*/mute_state) → LiveKit 이 처리하므로 무시 ──

      // [FIX 2026-06-03] leave 명시 처리.
      //   기존: leave 는 LiveKit ParticipantDisconnected 가 처리한다고 무시했으나,
      //   발신자가 '연결 중'(상대가 아직 LiveKit 미입장) 상태에서 상대가 종료하면
      //   LiveKit 이벤트가 오지 않아 발신자 화면이 영원히 '연결 중'에 멈춤.
      //   → WS leave 를 받으면 LiveKit 이벤트와 무관하게 직접 종료 처리.
      case 'leave': {
        const _myId = useStore.getState().user?.id
        if (from && _myId && from === _myId) break  // 본인 leave 에코 무시
        // 아직 LiveKit 에 다른 참가자가 남아 있으면(다자 통화) 종료하지 않음
        const remaining = lkRoomRef.current?.remoteParticipants?.size ?? 0
        if (remaining > 0) break
        ringtone?.stop?.()
        setCallEndState({ type:'remote_ended', name: fromName || '상대방' })
        if (recMediaRef.current && recMediaRef.current.state !== 'inactive') {
          try { recMediaRef.current.stop() } catch {}
        }
        clearInterval(recTimerRef.current)
        recAudioCtxRef.current?.close().catch(()=>{}); recAudioCtxRef.current = null
        setRecording(false)
        // [FIX 2026-06-03] 상대가 나가 통화 종료 → 나도 서버에 leave 전송해
        //   내 video_session/user_status 가 'in_call' 로 남지 않게 함.
        try {
          ws?.send(JSON.stringify({ type:'video_signal', roomId: room?.id, event:'leave' }))
        } catch (_) {}
        leaveLivekitRoom(lkRoomRef.current)
        lkRoomRef.current = null
        break
      }

      case 'peer_offline':
        ringtone?.stop?.()
        setCallEndState({ type:'peer_offline' })
        break

      case 'call_reject':
        console.log('[📞 VoiceOverlay-LK call_reject 수신]', { from, roomId: room?.id })
        ringtone?.stop?.()
        setCallEndState({ type:'rejected', name: data.fromName || from })
        // LiveKit Room 종료
        leaveLivekitRoom(lkRoomRef.current)
        lkRoomRef.current = null
        break

      case 'no_answer':
        ringtone?.stop?.()
        leaveLivekitRoom(lkRoomRef.current)
        lkRoomRef.current = null
        onClose()
        break

      // [FIX 2026-06-19] 수신자가 수락하면 즉시 발신 연결음(ringback) 정지.
      //   (기존: call_accept 처리가 없어 LiveKit ParticipantConnected 까지 기다림 →
      //    수락~LiveKit 입장 사이 연결음이 계속 들리던 문제)
      case 'call_accept':
      case 'call_accepted':
        ringtone?.stop?.()
        break

      // [FIX 2026-05-08 v6] switch_to_video 제거 — 영상↔음성 inline 토글 (LiveKit 자동 동기화)
      //   이전: case 'switch_to_video' → 상대방이 영상화면으로 전환 → 강제 화면 swap
      //   현재: setCameraEnabled() 만으로 양방향 토글, LiveKit 이 자동 publish/subscribe
      //         별도 WS 이벤트 불필요, 시스템 메시지 발생 안함

      case 'end_all':
        setCallEndState({ type:'remote_ended', name: data.fromName || '상대방' })
        if (recMediaRef.current && recMediaRef.current.state !== 'inactive') {
          recMediaRef.current.stop()
        }
        clearInterval(recTimerRef.current)
        recAudioCtxRef.current?.close().catch(()=>{}); recAudioCtxRef.current = null
        setRecording(false)
        leaveLivekitRoom(lkRoomRef.current)
        lkRoomRef.current = null
        break

      default: break
    }
  }, [room?.id, onClose, onSwitchVideo, ringtone])

  // ── video_invite 수신 → 통화 대기 알림 ──
  useEffect(() => {
    const handler = (e) => {
      const m = e.detail
      if (!m) return
      const mt = m.type || m.msg_type
      if (mt === 'video_invite' && m.senderId !== myId && m.roomId === room?.id) {
        let ct = 'voice'
        try { ct = JSON.parse(m.content||'{}').callType || 'voice' } catch {}
        setCallWaiting({ name: m.senderName || '상대방', callType: ct })
        setTimeout(() => setCallWaiting(null), 5000)
      }
    }
    window.addEventListener('_msgBus', handler)
    return () => window.removeEventListener('_msgBus', handler)
  }, [myId, room?.id])

  // ── 통화 종료 ──
  const hangup = useCallback(() => {
    const doCleanup = async () => {
      // 로컬 스트림 ref 정리
      localStreamRef.current = null
      // LiveKit Room 종료
      await leaveLivekitRoom(lkRoomRef.current)
      lkRoomRef.current = null
    }

    // [CHANGE 2026-06-25] 창 나가기 = 녹취 종료: 녹취 중이면 동일하게 egress 정지·파일 저장.
    //   keepalive:true → 창이 닫혀 컴포넌트가 언마운트돼도 stop 요청이 끝까지 전송됨.
    //   (서버는 즉시 응답 후 백그라운드 보관 → 종료 직후 채팅에 녹화 말풍선 도착.)
    //   추가 안전망: 서버 leave 핸들러 + WS close 핸들러도 본인 egress 를 보관.
    if (recording) {
      clearInterval(recTimerRef.current)
      try {
        const _t = useStore.getState().token || localStorage.getItem('at_token') || ''
        fetch(`/talk/api/rooms/${room?.id}/recording/stop`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${_t}` },
          body: JSON.stringify({ targetIdentity: myId }),
          keepalive: true,
        }).catch(() => {})
      } catch {}
      setRecording(false)
    }
    doCleanup()

    const wasConnected = everConnectedRef.current
    console.log('[📞 VoiceOverlay-LK hangup]', { wasConnected, elapsed, roomId: room?.id })
    // [FIX 2026-06-03] 그룹 통화(상대 2명 이상)에서는 end_all(전체 종료) 대신 leave 만 보내
    //   '나만' 퇴장. 기존엔 항상 end_all 이라 그룹에서 한 명이 끊으면 전원 종료되던 문제.
    const remoteCount = lkRoomRef.current?.remoteParticipants?.size ?? 0
    if (!wasConnected) {
      // 연결 전 종료 — invite_cancelled (수신자가 받은 토스트 닫힘)
      signal({ event: 'invite_cancelled', from: myId })
    } else if (remoteCount >= 2) {
      // 그룹 — 나만 퇴장 (나머지는 통화 유지)
      signal({ event: 'leave', from: myId, fromName: user?.username || '나' })
    } else {
      // 1:1 — 연결된 상태 종료: end_all (상대도 종료 화면)
      signal({ event: 'end_all', from: myId, fromName: user?.username || '나' })
    }
    signal({ event:'leave' })   // 서버 bookkeeping
    onCallRecord?.('voice', wasConnected ? elapsed : 0, wasConnected ? 'ended' : 'cancelled')

    if (wasConnected) {
      onCallEnding?.()
      setCallEndState({ type: 'ended', duration: elapsed })
    } else {
      onClose()
    }
  }, [signal, elapsed, onCallRecord, onClose, onCallEnding, room?.id, myId, user])

  const doClose = useCallback((endState) => {
    if (endState?.type === 'remote_ended') {
      onCallRecord?.('voice', elapsed, 'ended')
    }
    onClose()
  }, [onClose, elapsed, onCallRecord])

  useEffect(() => { hangupRef.current = hangup }, [hangup])

  // ── [FIX 2026-05-08 v6] remote_ended / ended / rejected / peer_offline: 3초 카운트다운 후 자동 종료 ──
  //   기존 버그: 거절 받았을 때 callEndState='rejected' 설정만 됨 → 화면 안 닫힘
  //   수정: 모든 종료 케이스 동일 처리 (3초 후 onClose)
  //   ChatFloatingWindow 의 at:callCleanup 핸들러는 안 건드림 (회귀 위험)
  useEffect(() => {
    if (!['remote_ended', 'ended', 'rejected', 'peer_offline'].includes(callEndState?.type)) return
    setRemoteEndCountdown(3)
    const capturedType = callEndState?.type
    const tick = setInterval(() => {
      setRemoteEndCountdown(prev => {
        if (prev <= 1) {
          clearInterval(tick)
          // [FIX 2026-05-10] doClose stale closure 수정 — onCloseRef 사용
          //   doClose 는 elapsed(매초 갱신) 의존 → setInterval 안에서 stale → onClose 미호출
          //   onCloseRef.current 는 항상 최신 onClose 참조 (위 useEffect 로 동기화)
          if (capturedType === 'remote_ended') onCallRecord?.('voice', elapsed, 'ended')
          onCloseRef.current?.()
          return null
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(tick)
  }, [callEndState]) // eslint-disable-line

  // ── 마이크 토글 — LiveKit setMicrophoneEnabled ──
  const toggleAudio = async () => {
    const next = !audioOn
    setAudioOn(next)
    try {
      await setMicEnabled(lkRoomRef.current, next)
    } catch(e) { console.warn('[음소거 토글]', e) }
    // mute_state WS 송신은 제거 — LiveKit TrackMuted/Unmuted 가 자동 브로드캐스트
  }

  // [FIX 2026-05-08 v6] 영상 토글 — LiveKit setCameraEnabled
  //   1:1 음성통화 안에서 영상 켜기/끄기 양방향 지원
  //   ON  → 자기 카메라 publish, 화면이 영상 모드 레이아웃으로 전환
  //   OFF → 카메라 unpublish, 음성 모드 레이아웃 복귀
  const toggleVideo = async () => {
    const next = !videoOn
    setVideoOn(next)
    try {
      await setCameraEnabled(lkRoomRef.current, next)
      if (!next) {
        setLocalVideoStream(null)
        return
      }
      // [FIX 2026-06-03] publish 직후 로컬 카메라 트랙을 직접 확보 (ref 콜백 타이밍 의존 제거).
      //   카메라 준비가 비동기라 트랙이 잡힐 때까지 짧게 재시도.
      const lp = lkRoomRef.current?.localParticipant
      let stream = null
      for (let i = 0; i < 20 && !stream; i++) {
        const pubs = lp?.videoTrackPublications?.values?.()
        if (pubs) {
          for (const pub of pubs) {
            const mst = pub.track?.mediaStreamTrack
            if (pub.track?.kind === 'video' && mst) {
              stream = new MediaStream([mst])
              break
            }
          }
        }
        if (!stream) await new Promise(r => setTimeout(r, 100))
      }
      if (stream) setLocalVideoStream(stream)
      else console.warn('[영상 토글] 로컬 카메라 트랙을 찾지 못함')
    } catch(e) {
      console.warn('[영상 토글]', e)
      setVideoOn(!next)  // 실패 시 롤백
      setLocalVideoStream(null)
    }
  }

  // ── 녹음 토글 — [CHANGE 2026-06-25] 클라이언트 MediaRecorder → 서버 egress(사용자녹취) ──
  //   POST /rooms/:id/recording/{start|stop} { targetIdentity: 내 id }
  //   · 시스템 자동녹취와 독립(본인 소유 통합본, 방 전체 음성 믹스, 서버 AES 암호화).
  //   · 종료 시 서버가 rec_record_ready 를 본인에게 push → 채팅에 '녹화' 말풍선(다운로드).
  const toggleRecording = async () => {
    if (!room?.id || !myId) return
    const token = useStore.getState().token || localStorage.getItem('at_token') || ''
    const on = recording
    setRecording(!on) // 낙관적
    try {
      const ep = on ? 'stop' : 'start'
      const r = await fetch(`/talk/api/rooms/${room.id}/recording/${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(on ? { targetIdentity: myId } : { targetIdentity: myId, targetName: myName }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || (r.status === 403 ? '녹취 권한이 없습니다.' : '녹취 처리 실패'))
      if (!on) {
        // 시작 → 경과 타이머
        recDurationRef.current = 0; setRecDuration(0)
        clearInterval(recTimerRef.current)
        recTimerRef.current = setInterval(() => { recDurationRef.current += 1; setRecDuration(d => d + 1) }, 1000)
        window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg: '내 녹취가 시작되었습니다.', type: 'info' } }))
      } else {
        clearInterval(recTimerRef.current)
        window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg: '내 녹취를 종료했습니다. 잠시 후 채팅에 녹화본이 도착합니다.', type: 'info' } }))
      }
    } catch (e) {
      setRecording(on) // 롤백
      clearInterval(recTimerRef.current)
      window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg: e.message || '녹취 처리 실패', type: 'error' } }))
    }
  }

  // ── 마운트 시 LiveKit Room 입장 ──
  useEffect(() => {
    if (!room?.id) return
    let cancelled = false

    ;(async () => {
      try {
        const lkRoom = await joinLivekitRoom({
          roomId: room.id,
          audio:  true,
          video:  false,

          onParticipantConnected: (p) => {
            if (cancelled) return
            console.log('[📞 VoiceOverlay-LK ParticipantConnected]', p.identity)
            // [FIX 2026-06-03] 참가자 입장만으로도 '연결됨'으로 간주 (마이크 없는 상대 대비).
            //   기존엔 오디오 트랙(onTrackSubscribed)에서만 everConnected=true → 마이크 없는
            //   상대가 들어오면 연결로 인식 못 해 종료가 invite_cancelled 로 잘못 처리됨.
            everConnectedRef.current = true
            // 참가자 메타 등록 (트랙은 onTrackSubscribed 에서 채워짐)
            setRemoteStreams(prev => ({
              ...prev,
              [p.identity]: {
                stream:    prev[p.identity]?.stream    || null,
                name:      p.name || prev[p.identity]?.name || '참가자',
                avatarUrl: prev[p.identity]?.avatarUrl || null,
                muted:     isParticipantMuted(p),
              }
            }))
          },

          onParticipantDisconnected: (p) => {
            if (cancelled) return
            console.log('[📞 VoiceOverlay-LK ParticipantDisconnected]', p.identity)
            const leaverName = p.name || '상대방'
            setRemoteStreams(prev => {
              const n = { ...prev }
              delete n[p.identity]
              return n
            })
            // 참가자 0명 → 1:1 통화 종료
            const remaining = lkRoomRef.current?.remoteParticipants?.size ?? 0
            if (remaining === 0) {
              ringtone?.stop?.()
              setCallEndState({ type:'remote_ended', name: leaverName })
              if (recMediaRef.current && recMediaRef.current.state !== 'inactive') {
                recMediaRef.current.stop()
              }
              clearInterval(recTimerRef.current)
              recAudioCtxRef.current?.close().catch(()=>{}); recAudioCtxRef.current = null
              setRecording(false)
            }
          },

          onTrackSubscribed: (track, participant) => {
            if (cancelled) return
            if (track.kind === 'audio') {
              everConnectedRef.current = true
              ringtone?.stop?.()
              const ms = trackToStream(track)
              setRemoteStreams(prev => ({
                ...prev,
                [participant.identity]: {
                  ...prev[participant.identity],
                  stream:    ms,
                  name:      participant.name || prev[participant.identity]?.name || '참가자',
                  avatarUrl: prev[participant.identity]?.avatarUrl || null,
                  muted:     isParticipantMuted(participant),
                }
              }))
            }
            // [FIX 2026-05-08 v6] 영상 트랙 — 상대방 카메라 켜면 별도 state 에 저장 (PIP 또는 메인 영상으로 표시)
            if (track.kind === 'video') {
              const ms = trackToStream(track)
              setRemoteVideos(prev => ({ ...prev, [participant.identity]: ms }))
            }
          },

          onTrackUnsubscribed: (track, participant) => {
            if (cancelled) return
            if (track.kind === 'audio') {
              setRemoteStreams(prev => {
                const cur = prev[participant.identity]
                if (!cur) return prev
                return { ...prev, [participant.identity]: { ...cur, stream: null } }
              })
            }
            // [FIX 2026-05-08 v6] 영상 트랙 unsubscribe — 카메라 끔
            if (track.kind === 'video') {
              setRemoteVideos(prev => {
                const next = { ...prev }
                delete next[participant.identity]
                return next
              })
            }
          },

          onActiveSpeakersChanged: (speakers) => {
            if (cancelled) return
            // 본인 제외한 첫 번째 발화자 (UI 가 단일 activeSpeaker 만 표시)
            const myIdentity = String(myId)
            const remoteSpeaker = speakers.find(p => p.identity !== myIdentity)
            setActiveSpeaker(remoteSpeaker?.identity || null)
          },

          onParticipantMuteChanged: (participant, pub, muted) => {
            if (cancelled) return
            if (pub.kind === 'audio') {
              setRemoteStreams(prev => {
                const cur = prev[participant.identity]
                if (!cur) return prev
                return { ...prev, [participant.identity]: { ...cur, muted } }
              })
            }
          },

          onConnectionStateChanged: (state) => {
            if (cancelled) return
            console.log('[📞 VoiceOverlay-LK connection state]', state)
          },

          onDisconnected: (reason) => {
            if (cancelled) return
            console.log('[📞 VoiceOverlay-LK disconnected]', reason)
          },
        })

        if (cancelled) {
          await leaveLivekitRoom(lkRoom)
          return
        }

        lkRoomRef.current = lkRoom
        // 로컬 audio MediaStream 추출 (녹음용)
        localStreamRef.current = getLocalAudioStream(lkRoom)

        // [FIX 2026-06-04] 입장 직후 '이미 방에 있던' 원격 참가자를 즉시 시드.
        //   onParticipantConnected 는 내 입장 이후 들어온 참가자만 발화하므로,
        //   기존 참가자(특히 음소거 입장)는 remoteStreams 에 안 잡혀 전체(grid) 토글이
        //   안 켜졌다. Flutter 처럼 room.remoteParticipants 를 직접 읽어 카운트를 맞춘다.
        try {
          const seedStreams = {}
          const seedVideos  = {}
          lkRoom.remoteParticipants?.forEach?.((p) => {
            seedStreams[p.identity] = {
              stream:    null,
              name:      p.name || '참가자',
              avatarUrl: null,
              muted:     isParticipantMuted(p),
            }
            // 이미 발행 중인 카메라 트랙이 있으면 영상도 시드
            const { video } = getParticipantTracks(p)
            if (video) {
              const ms = trackToStream(video)
              if (ms) seedVideos[p.identity] = ms
            }
          })
          if (Object.keys(seedStreams).length) {
            // 이벤트로 먼저 들어온 항목(prev)이 더 최신이므로 prev 가 우선
            setRemoteStreams(prev => ({ ...seedStreams, ...prev }))
          }
          if (Object.keys(seedVideos).length) {
            setRemoteVideos(prev => ({ ...seedVideos, ...prev }))
          }
        } catch (e) { console.warn('[VoiceOverlay] 기존 참가자 시드 실패', e) }

        console.log('[📞 VoiceOverlay-LK joined]', { roomId: room?.id })
      } catch (e) {
        console.error('[📞 VoiceOverlay-LK join 실패]', e)
        if (!cancelled) {
          setCallEndState({ type:'peer_offline' })
        }
      }
    })()

    return () => {
      cancelled = true
      // [FIX] unmount 시 lkRoom 정리 — 반복 통화 시 blank 화면 방지
      if (lkRoomRef.current) {
        leaveLivekitRoom(lkRoomRef.current).catch(() => {})
        lkRoomRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.id])

  // ── WS 리스너 (앱 레벨 이벤트만) ──
  useEffect(() => {
    if (!ws) return
    ws.addEventListener('message', handleWsMessage)
    return () => ws.removeEventListener('message', handleWsMessage)
  }, [ws, handleWsMessage])

  // ── 언마운트 시 정리 ──
  useEffect(() => () => {
    if (recMediaRef.current && recMediaRef.current.state !== 'inactive') {
      recMediaRef.current.stop()
    }
    clearInterval(recTimerRef.current)
    recAudioCtxRef.current?.close().catch(()=>{})

    // 모드 전환 중이 아니면 leave 송신 (서버 bookkeeping)
    try {
      if (!preventLeaveRef.current && ws && ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ type:'video_signal', roomId:room?.id, event:'leave' }))
    } catch {}

    leaveLivekitRoom(lkRoomRef.current)
    lkRoomRef.current = null
    localStreamRef.current = null
  }, []) // eslint-disable-line

  // ── [녹취 중 새 원격 스트림 실시간 연결] ──────────────────
  const connectedForRecRef = useRef(new Set())
  useEffect(() => {
    if (!recording || !recDestRef.current || !recAudioCtxRef.current) return
    const ctx  = recAudioCtxRef.current
    const dest = recDestRef.current
    Object.entries(remoteStreams).forEach(([id, { stream }]) => {
      if (connectedForRecRef.current.has(id)) return
      const at = stream?.getAudioTracks()[0]
      if (at) {
        try {
          ctx.createMediaStreamSource(new MediaStream([at])).connect(dest)
          connectedForRecRef.current.add(id)
          console.log('[녹취] 새 원격 스트림 자동 연결:', id)
        } catch(e) { console.warn('[녹취] 원격 스트림 연결 실패:', e) }
      }
    })
  }, [remoteStreams, recording])

  useEffect(() => {
    if (!recording) connectedForRecRef.current = new Set()
  }, [recording])

  // ────────────────────────────────────────────────────
  // ▼▼▼ 이하 렌더링 — 원본과 동일 ▼▼▼
  // ────────────────────────────────────────────────────

  // ── 음성통화 창 크기 상수 ─────────────────────────────────────
  // DEFAULT: 채팅창 헤더(44px) 아래 ~ 입력창(InputBar) 위까지
  // MINIMIZED: 헤더 아래 48px 높이 바 (참가자 아바타 + 통화 시간만 노출)
  // InputBar는 항상 노출 — zIndex 분리로 동시 이용 가능
  const CALL_DEFAULT_HEIGHT = 320   // 헤더 제외 기본 높이 (px)
  const CALL_MIN_HEIGHT     = 48    // 최소화 바 높이 (px)
  const CALL_HEADER_TOP     = 44    // 채팅창 헤더 높이

  const remoteEntries = Object.entries(remoteStreams)
  const speakerId = activeSpeaker
  const speakerName = speakerId ? (remoteStreams[speakerId]?.name || '참가자') : null

  const [viewMode, setViewMode] = useState('speaker')
  // [FIX 2026-06-04] Flutter 와 동일 — 영상이 있는 그룹(원격 2명+)이면 자동으로 분할(grid).
  //   단, 사용자가 발언자/전체를 직접 누르면 그 선택을 우선(자동 전환 중단).
  const userPickedViewRef = useRef(false)
  useEffect(() => {
    if (userPickedViewRef.current) return
    const hasVideo = videoOn || Object.keys(remoteVideos).length > 0
    if (Object.keys(remoteStreams).length > 1 && hasVideo && viewMode !== 'grid') {
      setViewMode('grid')
    }
  }, [videoOn, remoteVideos, remoteStreams, viewMode])

  const S = {
    overlay: globalMode ? {
      // ── 전역 독립 플로팅 창 (ChatPage 최상위 렌더) ──────────
      // 채팅창과 완전히 독립 — 어떤 채팅방을 열거나 닫아도 유지
      // DEFAULT: 320×440, MIN(최소화 바): 260×48
      // 위치: 화면 우측 하단 고정 (드래그 미지원 — 단순 고정 위치)
      position: 'fixed',
      ...(pos
        ? { left: pos.left, top: pos.top }
        : { right: initRight, bottom: initBottom }
      ),
      width: minimized ? W_MIN : W,
      height: minimized ? H_MIN : H,
      background: '#09090f',
      display: 'flex',
      flexDirection: 'column',
      borderRadius: 14,
      overflow: 'hidden',
      boxShadow: '0 8px 32px rgba(0,0,0,0.55), 0 2px 8px rgba(0,0,0,0.3)',
      border: '1px solid rgba(255,255,255,0.08)',
      zIndex: 4000,
      transition: 'width .2s ease, height .22s ease',
      cursor: 'default',
    } : {
      // ── 채팅창 내 인라인 오버레이 (기존 방식) ──────────────
      // [수정] 입력창(FloatInputBar)을 덮지 않도록 bottom:auto + height 고정
      position:'absolute', left:0, right:0,
      top: CALL_HEADER_TOP,
      height: minimized ? CALL_MIN_HEIGHT : CALL_DEFAULT_HEIGHT,
      background:'#09090f',
      display:'flex', flexDirection:'column',
      transform: open ? 'translateY(0)' : 'translateY(-100%)',
      transition:'transform .32s cubic-bezier(.4,0,.2,1), height .22s ease',
      zIndex: 50,
      borderRadius: minimized ? '0 0 10px 10px' : '0 0 12px 12px',
      overflow:'hidden',
      boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
      pointerEvents: 'auto',
    },
  }

  const focusEntry = speakerId
    ? [speakerId, remoteStreams[speakerId] || {}]
    : remoteEntries.length > 0 ? remoteEntries[0] : null

  return (
    <>
      {remoteEntries.map(([uid,{stream}]) =>
        stream
          ? <RemoteAudio
              key={uid}
              stream={stream}
              audioElemsRef={audioElemsRef}
              speakerVol={speakerVol}
              activeSpeakerId={activeSpeakerId}
            />
          : null
      )}

      <div style={S.overlay} ref={dragRef}>
        {/* ── globalMode 드래그 핸들 ── */}
        {globalMode && (
          <div
            onMouseDown={onDragStart}
            style={{ position:'absolute', top:0, left:0, right:0, height:40,
              cursor:'grab', zIndex:1 }}
          />
        )}
        {/* ── 최소화 바 (CALL_MIN_HEIGHT=48px) — 입력창 동시 이용 모드 ── */}
        {minimized && (
          <div style={{
            height: CALL_MIN_HEIGHT, display:'flex', alignItems:'center',
            padding:'0 12px', gap:10, flexShrink:0,
            borderBottom:'.5px solid rgba(255,255,255,0.08)',
          }}>
            {/* 참가자 아바타 스택 */}
            <div style={{ display:'flex', gap:-4, flexShrink:0 }}>
              <div style={{ width:26, height:26, borderRadius:'50%', background:'#1e40af',
                border:'1.5px solid #09090f', display:'flex', alignItems:'center',
                justifyContent:'center', fontSize:10, fontWeight:700, color:'#fff' }}>
                {initial(myName)}
              </div>
              {remoteEntries.slice(0,2).map(([uid,{name}],i) => (
                <div key={uid} style={{ width:26, height:26, borderRadius:'50%',
                  background: tileColor(uid), border:'1.5px solid #09090f',
                  display:'flex', alignItems:'center', justifyContent:'center',
                  fontSize:10, fontWeight:700, color:'#fff', marginLeft:-8, zIndex:2-i }}>
                  {initial(name||'?')}
                </div>
              ))}
            </div>
            {/* 통화 시간 + 상태 */}
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontSize:11, fontWeight:600, color:'rgba(255,255,255,0.8)' }}>
                음성통화 중
              </div>
              <div style={{ fontSize:10, color:'rgba(255,255,255,0.35)', fontVariantNumeric:'tabular-nums' }}>
                {fmtElapsed(elapsed)}
                {remoteEntries.length > 0 && <span style={{ marginLeft:5, fontSize:9, color:'rgba(255,255,255,0.2)' }}>{1+remoteEntries.length}명</span>}
              </div>
            </div>
            {/* 대화창 이동 버튼 */}
            {onOpenChat && (
              <button onClick={onOpenChat}
                title="대화창으로 이동"
                style={{ width:28, height:28, borderRadius:'50%', border:'none', cursor:'pointer',
                  background:'rgba(255,255,255,0.08)', display:'flex', alignItems:'center',
                  justifyContent:'center', flexShrink:0, marginRight:2 }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth="2" strokeLinecap="round">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                </svg>
              </button>
            )}
            {/* 음소거 토글 (미니) */}
            <button onClick={toggleAudio}
              style={{ width:28, height:28, borderRadius:'50%', border:'none', cursor:'pointer',
                background: audioOn ? 'rgba(255,255,255,0.08)' : 'rgba(239,68,68,0.2)',
                display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
              {audioOn
                ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth="2" strokeLinecap="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 006 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 01-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>
                : <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2" strokeLinecap="round"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 005.12 2.12M15 9.34V4a3 3 0 00-5.94-.6"/><path d="M17 16.95A7 7 0 015 12v-2"/></svg>
              }
            </button>
            {/* 펼치기 버튼 */}
            <button onClick={onMinimize}
              style={{ width:28, height:28, borderRadius:'50%', border:'none', cursor:'pointer',
                background:'rgba(255,255,255,0.08)', display:'flex', alignItems:'center',
                justifyContent:'center', flexShrink:0 }}>
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="1.8" strokeLinecap="round"><path d="M2 4l4 4 4-4"/></svg>
            </button>
            {/* 종료 버튼 (미니) */}
            <button onClick={() => hangup('ended')}
              style={{ width:28, height:28, borderRadius:'50%', border:'none', cursor:'pointer',
                background:'rgba(239,68,68,0.2)', display:'flex', alignItems:'center',
                justifyContent:'center', flexShrink:0 }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2.2" strokeLinecap="round"><path d="M22 16.92v3a2 2 0 01-2.18 2A19.8 19.8 0 012.12 4.18"/><line x1="4" y1="4" x2="20" y2="20"/></svg>
            </button>
          </div>
        )}

        {/* ── 종료/거절 오버레이 ── */}
        {callEndState && (
          <div style={{ position:'absolute', inset:0, zIndex:50,
            background:'rgba(9,9,15,0.95)',
            display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:10 }}>
            <div style={{ width:52, height:52, borderRadius:'50%',
              background: callEndState.type==='rejected' ? 'rgba(239,68,68,0.15)' : 'rgba(255,255,255,0.07)',
              border: `1.5px solid ${callEndState.type==='rejected' ? 'rgba(239,68,68,0.4)' : 'rgba(255,255,255,0.15)'}`,
              display:'flex', alignItems:'center', justifyContent:'center' }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
                stroke={callEndState.type==='rejected' ? '#f87171' : 'rgba(255,255,255,0.55)'}
                strokeWidth="2" strokeLinecap="round">
                <path d="M22 16.92v3a2 2 0 01-2.18 2A19.8 19.8 0 012.12 4.18 2 2 0 014.11 2h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l.98-.98a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 16.92z"/>
                <line x1="4" y1="4" x2="20" y2="20" strokeWidth="1.8"/>
              </svg>
            </div>
            <div style={{ fontSize:15, fontWeight:700,
              color: callEndState.type==='rejected' ? '#fca5a5' : 'rgba(255,255,255,0.8)' }}>
              {callEndState.type==='rejected' ? '통화 거절됨' : '통화 종료'}
            </div>
            <div style={{ fontSize:11, color:'rgba(255,255,255,0.38)', textAlign:'center' }}>
              {callEndState.type==='rejected'
                ? `${callEndState.name} 님이 거절했습니다`
                : callEndState.type==='remote_ended'
                  ? `${callEndState.name} 님이 통화를 종료했습니다`
                  : `통화 시간 ${fmtElapsed(callEndState.duration || 0)}`
              }
            </div>
            {/* [FIX 2026-05-08 v6] 자동 종료 케이스 — remote_ended / ended / rejected / peer_offline */}
            {['remote_ended', 'ended', 'rejected', 'peer_offline'].includes(callEndState.type) ? (
              <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:6, marginTop:6 }}>
                <div style={{ fontSize:11, color:'rgba(255,255,255,0.35)' }}>
                  {remoteEndCountdown}초 후 자동으로 닫힙니다
                </div>
                <div style={{ display:'flex', gap:8 }}>
                  <button onClick={() => { setRemoteEndCountdown(null); doClose(callEndState) }}
                    style={{ padding:'7px 18px', borderRadius:20, fontSize:11, fontWeight:600,
                      border:'none', cursor:'pointer', background:'rgba(255,255,255,0.1)',
                      color:'rgba(255,255,255,0.65)', fontFamily:'inherit' }}>지금 닫기</button>
                  {/* rejected/peer_offline 인 경우 — "다시 전화" 옵션 제공 */}
                  {(callEndState.type === 'rejected' || callEndState.type === 'peer_offline') && (
                    <button onClick={() => { setRemoteEndCountdown(null); doClose(callEndState); setTimeout(() => onRetry?.(), 100) }}
                      style={{ padding:'7px 18px', borderRadius:20, fontSize:11, fontWeight:600,
                        border:'none', cursor:'pointer', background:'#265DA6',
                        color:'#fff', fontFamily:'inherit' }}>다시 전화</button>
                  )}
                </div>
              </div>
            ) : (
              <div style={{ display:'flex', gap:10, marginTop:6 }}>
                <button onClick={() => doClose(callEndState)}
                  style={{ padding:'7px 18px', borderRadius:20, fontSize:11, fontWeight:600,
                    border:'none', cursor:'pointer', background:'rgba(255,255,255,0.1)',
                    color:'rgba(255,255,255,0.65)', fontFamily:'inherit' }}>닫기</button>
                <button onClick={() => { doClose(callEndState); setTimeout(() => onRetry?.(), 100) }}
                  style={{ padding:'7px 18px', borderRadius:20, fontSize:11, fontWeight:600,
                    border:'none', cursor:'pointer', background:'#265DA6',
                    color:'#fff', fontFamily:'inherit' }}>다시 전화</button>
              </div>
            )}
            {recUploadState && (
              <div style={{ width:'80%', marginTop:6 }}>
                {recUploadState === 'uploading' && (
                  <div>
                    <div style={{ display:'flex', justifyContent:'space-between', marginBottom:4 }}>
                      <span style={{ fontSize:9, color:'rgba(255,255,255,0.4)' }}>녹취 파일 저장 중...</span>
                    </div>
                    <div style={{ height:3, borderRadius:2, background:'rgba(255,255,255,0.08)', overflow:'hidden' }}>
                      <div style={{ height:'100%', borderRadius:2, background:'linear-gradient(90deg,#6366f1,#818cf8)',
                        animation:'vcrecProgress 1.4s ease-in-out infinite' }}/>
                    </div>
                    <style>{`@keyframes vcrecProgress{0%{width:0%;margin-left:0%}50%{width:60%;margin-left:20%}100%{width:0%;margin-left:100%}}`}</style>
                  </div>
                )}
                {recUploadState === 'done' && (
                  <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5, padding:'4px 8px',
                    borderRadius:8, background:'rgba(34,197,94,0.12)', border:'.5px solid rgba(34,197,94,0.25)' }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                    <span style={{ fontSize:10, color:'#4ade80' }}>녹취 저장 완료</span>
                  </div>
                )}
                {recUploadState === 'error' && (
                  <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5, padding:'4px 8px',
                    borderRadius:8, background:'rgba(239,68,68,0.12)', border:'.5px solid rgba(239,68,68,0.25)' }}>
                    <span style={{ fontSize:10, color:'#f87171' }}>저장 실패 · 로컬 저장됨</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ── 통화 대기 알림 ── */}
        {callWaiting && (
          <div style={{ background:'rgba(249,208,0,0.1)', borderBottom:'.5px solid rgba(249,208,0,0.18)',
            padding:'5px 12px', display:'flex', alignItems:'center', gap:6, flexShrink:0 }}>
            <svg width="11" height="11" viewBox="0 0 20 20" fill="rgba(249,208,0,0.9)" stroke="none">
              <path d="M3 4a2 2 0 012-2h1.5l2 4.5-2 1.5a9 9 0 004.5 4.5L12.5 11l4.5 2V15a2 2 0 01-2 2C7 17 3 11.5 3 4z"/>
            </svg>
            <span style={{ fontSize:10, color:'rgba(249,208,0,0.85)' }}>
              {callWaiting.name} 님이 {callWaiting.callType==='video'?'영상':'음성'}통화를 요청했습니다
            </span>
          </div>
        )}

        {/* ── 헤더 ── */}
        <div style={{ padding:'8px 12px 0', display:'flex', alignItems:'center', justifyContent:'space-between', flexShrink:0 }}>
          <div>
            <div style={{ fontSize:12, fontWeight:700, color:'rgba(255,255,255,0.85)' }}>
              {room?.name || '음성통화'}
            </div>
            <div style={{ fontSize:11, color:'rgba(255,255,255,0.3)', fontVariantNumeric:'tabular-nums', marginTop:1 }}>
              {fmtElapsed(elapsed)}
              {remoteEntries.length > 0 && <span style={{ marginLeft:6, fontSize:9, color:'rgba(255,255,255,0.2)' }}>{1+remoteEntries.length}명</span>}
            </div>
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            {remoteEntries.length > 1 && (
              <div style={{ display:'flex', gap:3 }}>
                {[['speaker','발언자'],['grid','전체']].map(([k,l]) => (
                  <button key={k} onClick={() => { userPickedViewRef.current = true; setViewMode(k) }}
                    style={{ padding:'3px 8px', borderRadius:7, border:'none', cursor:'pointer',
                      fontFamily:'inherit', fontSize:9, fontWeight:500,
                      background: viewMode===k ? '#6366f1' : 'rgba(255,255,255,0.08)',
                      color: viewMode===k ? '#fff' : 'rgba(255,255,255,0.4)' }}>
                    {l}
                  </button>
                ))}
              </div>
            )}
            <button onClick={onMinimize} style={{ width:24, height:24, background:'rgba(255,255,255,0.08)', border:'none', borderRadius:'50%', display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer' }}>
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="1.8" strokeLinecap="round"><path d="M2 8l4-4 4 4"/></svg>
            </button>
          </div>
        </div>

        {/* ── 상단 참여자 바 ── */}
        <div style={{ padding:'6px 12px', background:'rgba(255,255,255,0.03)', borderBottom:'.5px solid rgba(255,255,255,0.05)',
          display:'flex', gap:10, alignItems:'center', flexShrink:0, overflowX:'auto', scrollbarWidth:'none' }}>
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:2, flexShrink:0 }}>
            <div style={{ position:'relative' }}>
              <div style={{ width:26, height:26, borderRadius:'50%', background:'#1e40af',
                border: `1.5px solid ${!audioOn ? '#ef4444' : 'rgba(255,255,255,0.2)'}`,
                display:'flex', alignItems:'center', justifyContent:'center', fontSize:10, fontWeight:700, color:'#fff' }}>
                {initial(myName)}
              </div>
              <div style={{ position:'absolute', bottom:-1, right:-1, width:8, height:8, borderRadius:'50%',
                background: audioOn ? '#22c55e' : '#ef4444', border:'1.5px solid #09090f' }}/>
            </div>
            <span style={{ fontSize:7, color:'rgba(255,255,255,0.35)' }}>나</span>
          </div>
          {remoteEntries.map(([uid, { name, muted, avatarUrl }]) => (
            <div key={uid} style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:2, flexShrink:0 }}>
              <div style={{ position:'relative' }}>
                <div style={{ width:26, height:26, borderRadius:'50%', background: tileColor(uid),
                  border: uid===speakerId ? '1.5px solid #6366f1' : '1.5px solid rgba(255,255,255,0.15)',
                  display:'flex', alignItems:'center', justifyContent:'center', fontSize:10, fontWeight:700, color:'#fff',
                  overflow:'hidden' }}>
                  {avatarUrl
                    ? <img src={avatarUrl} style={{ width:'100%', height:'100%', objectFit:'cover' }} alt="" />
                    : initial(name)
                  }
                </div>
                <div style={{ position:'absolute', bottom:-1, right:-1, width:8, height:8, borderRadius:'50%',
                  background: uid===speakerId ? '#6366f1' : muted ? '#ef4444' : '#22c55e', border:'1.5px solid #09090f' }}/>
              </div>
              <span style={{ fontSize:7, color: uid===speakerId ? 'rgba(99,102,241,0.8)' : 'rgba(255,255,255,0.3)',
                maxWidth:36, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                {(name||'참가자').split(' ')[0]}
              </span>
            </div>
          ))}
        </div>

        {/* ── 녹음 버튼 ── */}
        <div style={{ display:'flex', justifyContent:'center', padding:'8px 0 0', flexShrink:0 }}>
          <button onClick={toggleRecording} style={{
            display:'flex', alignItems:'center', gap:6,
            background: recording ? 'rgba(239,68,68,0.15)' : 'rgba(255,255,255,0.07)',
            border: recording ? '.5px solid rgba(239,68,68,0.4)' : '.5px solid rgba(255,255,255,0.12)',
            borderRadius:14, padding:'4px 12px',
            color: recording ? '#fca5a5' : 'rgba(255,255,255,0.5)',
            fontSize:10, cursor:'pointer', fontFamily:'inherit',
          }}>
            <div style={{ width:6, height:6, borderRadius:'50%',
              background: recording ? '#ef4444' : 'rgba(255,255,255,0.4)',
              animation: recording ? 'vcpulse 1s ease-in-out infinite' : 'none' }}/>
            {recording ? `녹음 중 ${fmtElapsed(recDuration)}` : '통화 녹음 시작'}
          </button>
        </div>

        {/* ── 메인 영역: 발언자 포커스 뷰 ── */}
        {(viewMode === 'speaker' || remoteEntries.length <= 1) && (
          <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', padding:'0 16px', minHeight:0 }}>
            {remoteEntries.length === 0 ? (
              <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:12 }}>
                <div style={{ position:'relative', width:90, height:90, display:'flex', alignItems:'center', justifyContent:'center' }}>
                  <div style={{ position:'absolute', inset:0, borderRadius:'50%', border:'1.5px solid rgba(99,102,241,0.35)',
                    animation:'vcring 2.5s ease infinite' }}/>
                  <div style={{ position:'absolute', inset:-10, borderRadius:'50%', border:'1px solid rgba(99,102,241,0.18)',
                    animation:'vcring 2.5s ease infinite .6s' }}/>
                  <div style={{ width:64, height:64, borderRadius:'50%', background:'#1e40af',
                    display:'flex', alignItems:'center', justifyContent:'center', fontSize:22, fontWeight:700, color:'#fff' }}>
                    {initial(myName)}
                  </div>
                </div>
                <div style={{ fontSize:13, fontWeight:600, color:'rgba(255,255,255,0.8)' }}>{myName}</div>
                <div style={{ display:'flex', alignItems:'center', gap:5, padding:'4px 12px', borderRadius:10,
                  background:'rgba(99,102,241,0.1)', border:'.5px solid rgba(99,102,241,0.25)' }}>
                  <div style={{ width:5, height:5, borderRadius:'50%', background:'#6366f1', animation:'vcpulse 1s ease-in-out infinite' }}/>
                  <span style={{ fontSize:10, color:'#a5b4fc' }}>연결 중...</span>
                </div>
                {(() => {
                  const remaining = Math.max(0, 30 - Math.floor((elapsed||0)/1000))
                  return remaining > 0 && remaining <= 30 ? (
                    <div style={{ fontSize:10, color:'rgba(255,255,255,0.3)', fontVariantNumeric:'tabular-nums' }}>
                      {remaining}초 후 자동 종료
                    </div>
                  ) : null
                })()}
                <style>{`@keyframes vcring{0%{transform:scale(1);opacity:.5}70%{transform:scale(1.5);opacity:0}100%{transform:scale(1.5);opacity:0}}`}</style>
              </div>
            ) : focusEntry ? (() => {
              // [FIX 2026-05-08 v6] 영상 모드 — videoOn(내영상) 또는 remoteVideos(상대영상) 있으면 영상 레이아웃
              const peerId = focusEntry[0]
              const peerVideo = remoteVideos[peerId]
              const isVideoMode = videoOn || !!peerVideo
              if (isVideoMode) {
                return (
                  <div style={{ position:'relative', width:'100%', maxWidth:520, aspectRatio:'4 / 3',
                    background:'#000', borderRadius:12, overflow:'hidden',
                    border:'.5px solid rgba(255,255,255,0.06)' }}>
                    {/* 메인 — 상대 영상 (있으면) 또는 큰 아바타 */}
                    {peerVideo ? (
                      <video
                        ref={el => {
                          if (el && el.srcObject !== peerVideo) {
                            el.srcObject = peerVideo
                            el.play().catch(()=>{})
                          }
                        }}
                        autoPlay playsInline muted
                        style={{ width:'100%', height:'100%', objectFit:'cover', background:'#000' }}
                      />
                    ) : (
                      <div style={{ width:'100%', height:'100%', display:'flex', alignItems:'center',
                        justifyContent:'center', flexDirection:'column', gap:10,
                        background: 'linear-gradient(135deg, #1f2937 0%, #111827 60%, #0a1018 100%)' }}>
                        <div style={{ width:90, height:90, borderRadius:'50%', background: tileColor(peerId),
                          display:'flex', alignItems:'center', justifyContent:'center',
                          fontSize:32, fontWeight:700, color:'#fff', opacity:0.9 }}>
                          {focusEntry[1].avatarUrl
                            ? <img src={focusEntry[1].avatarUrl} style={{ width:'100%', height:'100%',
                                objectFit:'cover', borderRadius:'50%' }} alt="" />
                            : initial(focusEntry[1].name || '참가자')
                          }
                        </div>
                        <div style={{ fontSize:13, fontWeight:600, color:'rgba(255,255,255,0.85)' }}>
                          {focusEntry[1].name || '참가자'}
                        </div>
                        <div style={{ fontSize:10, color:'rgba(255,255,255,0.45)' }}>영상 꺼짐</div>
                      </div>
                    )}

                    {/* 본인 PIP — videoOn 일 때만 우상단에 표시 */}
                    {videoOn && (
                      <div style={{ position:'absolute', top:8, right:8, width:80, height:108,
                        borderRadius:8, overflow:'hidden', border:'1.5px solid #fff',
                        boxShadow:'0 4px 12px rgba(0,0,0,0.5)',
                        background:'linear-gradient(135deg,#3b82f6, #1e40af)' }}>
                        <video
                          ref={el => {
                            if (el && localVideoStream && el.srcObject !== localVideoStream) {
                              el.srcObject = localVideoStream
                              el.play().catch(()=>{})
                            }
                          }}
                          autoPlay playsInline muted
                          style={{ width:'100%', height:'100%', objectFit:'cover',
                            transform:'scaleX(-1)' /* 셀카 미러링 */ }}
                        />
                      </div>
                    )}

                    {/* 하단 정보 바 */}
                    <div style={{ position:'absolute', bottom:8, left:8, right:8,
                      display:'flex', alignItems:'center', justifyContent:'space-between',
                      padding:'4px 10px', borderRadius:8,
                      background:'rgba(0,0,0,0.5)', backdropFilter:'blur(8px)' }}>
                      <span style={{ fontSize:11, color:'#fff', fontWeight:500 }}>
                        {focusEntry[1].name || '참가자'}
                      </span>
                      {focusEntry[1].muted && (
                        <svg width="12" height="12" viewBox="0 0 20 20" fill="none"
                          stroke="#f87171" strokeWidth="2" strokeLinecap="round">
                          <path d="M10 2a3 3 0 013 3v2M7 7v3a3 3 0 005.9.7M4 4l12 12"/>
                        </svg>
                      )}
                    </div>
                  </div>
                )
              }
              return (
              <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:10 }}>
                <div style={{ position:'relative', display:'flex', alignItems:'center', justifyContent:'center',
                  width:96, height:96 }}>
                  {speakerId === focusEntry[0] && (
                    <>
                      <div style={{ position:'absolute', inset:0, borderRadius:'50%', border:'1.5px solid rgba(99,102,241,0.45)',
                        animation:'vcring 2s ease infinite' }}/>
                      <div style={{ position:'absolute', inset:-8, borderRadius:'50%', border:'1px solid rgba(99,102,241,0.2)',
                        animation:'vcring 2s ease infinite .5s' }}/>
                    </>
                  )}
                  <div style={{ width:70, height:70, borderRadius:'50%', background: tileColor(focusEntry[0]),
                    display:'flex', alignItems:'center', justifyContent:'center', fontSize:24, fontWeight:700, color:'#fff',
                    border: speakerId===focusEntry[0] ? '2px solid #6366f1' : '2px solid rgba(255,255,255,0.15)',
                    overflow:'hidden', flexShrink:0 }}>
                    {focusEntry[1].avatarUrl
                      ? <img src={focusEntry[1].avatarUrl} style={{ width:'100%', height:'100%', objectFit:'cover' }} alt="" />
                      : initial(focusEntry[1].name || '참가자')
                    }
                  </div>
                </div>
                <div style={{ fontSize:13, fontWeight:600, color:'#fff' }}>
                  {focusEntry[1].name || '참가자'}
                </div>
                {speakerId === focusEntry[0] ? (
                  <div style={{ display:'flex', gap:3, alignItems:'flex-end', height:14 }}>
                    {[0,.06,.12,.18,.1].map((d,i) => (
                      <div key={i} style={{ width:3, background:'#6366f1', borderRadius:2,
                        animation:`vcspeakbar .45s ease infinite ${d}s`, height:3 }}/>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize:9, color:'rgba(255,255,255,0.35)' }}>
                    {focusEntry[1].muted ? '음소거' : '통화 중'}
                  </div>
                )}
                <style>{`@keyframes vcspeakbar{0%,100%{height:3px}50%{height:13px}}`}</style>
                {remoteEntries.length === 1 && (
                  <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:3, marginTop:6 }}>
                    <div style={{ width:32, height:32, borderRadius:'50%', background:'#1e40af',
                      display:'flex', alignItems:'center', justifyContent:'center', fontSize:11, fontWeight:700, color:'#fff',
                      opacity:0.7, border: audioOn ? '1.5px solid rgba(255,255,255,0.2)' : '1.5px solid #ef4444' }}>
                      {initial(myName)}
                    </div>
                    <div style={{ fontSize:8, color:'rgba(255,255,255,0.3)' }}>
                      {!audioOn ? '음소거' : '나'}
                    </div>
                  </div>
                )}
              </div>
              )
            })() : null}
          </div>
        )}

        {/* ── 전체 그리드 뷰 (그룹 3명+) ── */}
        {viewMode === 'grid' && remoteEntries.length > 1 && (
          <div style={{ flex:1, padding:'8px', display:'grid', minHeight:0,
            gridTemplateColumns: `repeat(${(1 + remoteEntries.length) <= 4 ? 2 : 3}, 1fr)`,
            gridAutoRows: '1fr',
            gap:4 }}>
            {/* 본인 타일 — 영상 ON 이면 영상, 아니면 아바타 */}
            <div style={{ position:'relative', background:'#141428', borderRadius:10,
              display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center',
              gap:5, padding:'10px 6px', border:'.5px solid rgba(255,255,255,0.08)', overflow:'hidden' }}>
              {videoOn ? (
                <>
                  <video
                    ref={el => {
                      if (el && localVideoStream && el.srcObject !== localVideoStream) {
                        el.srcObject = localVideoStream
                        el.play().catch(()=>{})
                      }
                    }}
                    autoPlay playsInline muted
                    style={{ position:'absolute', inset:0, width:'100%', height:'100%',
                      objectFit:'cover', transform:'scaleX(-1)' }}
                  />
                  <div style={{ position:'absolute', bottom:4, left:4, right:4,
                    display:'flex', justifyContent:'space-between', alignItems:'center',
                    background:'rgba(0,0,0,0.5)', padding:'2px 6px', borderRadius:4, backdropFilter:'blur(4px)' }}>
                    <span style={{ fontSize:9, color:'#fff', fontWeight:500 }}>{myName} (나)</span>
                    {!audioOn && <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2">
                      <line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 005.12 2.12M15 9.34V4a3 3 0 00-5.94-.6"/>
                    </svg>}
                  </div>
                </>
              ) : (
                <>
                  <div style={{ width:36, height:36, borderRadius:'50%', background:'#1e40af',
                    display:'flex', alignItems:'center', justifyContent:'center', fontSize:13, fontWeight:700, color:'#fff' }}>
                    {initial(myName)}
                  </div>
                  <div style={{ fontSize:9, color:'rgba(255,255,255,0.6)', fontWeight:500 }}>{myName}</div>
                  <div style={{ fontSize:8, color:'rgba(255,255,255,0.3)' }}>{audioOn ? '나' : '음소거'}</div>
                </>
              )}
            </div>
            {/* 원격 참가자 타일 — 영상 트랙 있으면 영상, 아니면 아바타 */}
            {remoteEntries.map(([uid, { name, muted, avatarUrl }]) => {
              const peerVideo = remoteVideos[uid]
              return (
              <div key={uid} style={{ position:'relative', background:'#141428', borderRadius:10,
                display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center',
                gap:5, padding:'10px 6px', overflow:'hidden',
                border: uid===speakerId ? '1.5px solid rgba(99,102,241,0.55)' : '.5px solid rgba(255,255,255,0.06)' }}>
                {peerVideo ? (
                  <>
                    <video
                      ref={el => {
                        if (el && el.srcObject !== peerVideo) { el.srcObject = peerVideo; el.play().catch(()=>{}) }
                      }}
                      autoPlay playsInline muted
                      style={{ position:'absolute', inset:0, width:'100%', height:'100%', objectFit:'cover' }}
                    />
                    <div style={{ position:'absolute', bottom:4, left:4, right:4,
                      display:'flex', justifyContent:'space-between', alignItems:'center',
                      background:'rgba(0,0,0,0.5)', padding:'2px 6px', borderRadius:4, backdropFilter:'blur(4px)' }}>
                      <span style={{ fontSize:9, color:'#fff', fontWeight: uid===speakerId ? 600 : 500 }}>
                        {(name||'참가자').split(' ')[0]}
                      </span>
                      {muted && <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2">
                        <line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 005.12 2.12M15 9.34V4a3 3 0 00-5.94-.6"/>
                      </svg>}
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ width:36, height:36, borderRadius:'50%', background: tileColor(uid),
                      display:'flex', alignItems:'center', justifyContent:'center', fontSize:13, fontWeight:700, color:'#fff',
                      overflow:'hidden' }}>
                      {avatarUrl ? <img src={avatarUrl} style={{ width:'100%', height:'100%', objectFit:'cover' }} alt="" /> : initial(name)}
                    </div>
                    <div style={{ fontSize:9, color: uid===speakerId ? '#fff' : 'rgba(255,255,255,0.65)', fontWeight: uid===speakerId ? 600 : 400 }}>
                      {(name||'참가자').split(' ')[0]}
                    </div>
                    {uid===speakerId ? (
                      <div style={{ display:'flex', gap:2, alignItems:'flex-end', height:9 }}>
                        {[0,.06,.12].map((d,i) => (
                          <div key={i} style={{ width:2.5, background:'#6366f1', borderRadius:2,
                            animation:`vcspeakbar .45s ease infinite ${d}s`, height:3 }}/>
                        ))}
                      </div>
                    ) : muted ? (
                      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="rgba(239,68,68,0.6)" strokeWidth="2">
                        <line x1="1" y1="1" x2="23" y2="23"/>
                        <path d="M9 9v3a3 3 0 005.12 2.12M15 9.34V4a3 3 0 00-5.94-.6"/>
                      </svg>
                    ) : (
                      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="2">
                        <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z"/>
                        <path d="M19 10v2a7 7 0 01-14 0v-2"/>
                      </svg>
                    )}
                  </>
                )}
              </div>
              )
            })}
          </div>
        )}

        {/* ── 장치 선택 팝업 (web only) ── */}
        {!isMobileOrTablet && devicePanel && (
          <div style={{ position:'absolute', bottom:90, left:'50%', transform:'translateX(-50%)',
            background:'#1a1a2e', border:'.5px solid rgba(255,255,255,0.15)', borderRadius:10,
            padding:'8px 0', minWidth:220, zIndex:200, boxShadow:'0 4px 24px rgba(0,0,0,0.6)' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize:10, color:'rgba(255,255,255,0.4)', padding:'4px 14px 6px', fontWeight:600 }}>
              {devicePanel === 'mic' ? '마이크 장치' : '스피커 장치'}
            </div>
            {(devicePanel === 'mic' ? devices.mics : devices.speakers).map(d => (
              <div key={d.deviceId} onClick={() => {
                  devicePanel === 'mic' ? changeMic(d.deviceId) : changeSpeaker(d.deviceId)
                  setDevicePanel(null)
                }}
                style={{ padding:'7px 14px', fontSize:11, cursor:'pointer',
                  color: (devicePanel==='mic' ? activeMicId : activeSpeakerId) === d.deviceId
                    ? '#60a5fa' : 'rgba(255,255,255,0.75)',
                  background: (devicePanel==='mic' ? activeMicId : activeSpeakerId) === d.deviceId
                    ? 'rgba(99,102,241,0.12)' : 'transparent',
                  display:'flex', alignItems:'center', gap:6 }}>
                {(devicePanel==='mic' ? activeMicId : activeSpeakerId) === d.deviceId && (
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg>
                )}
                <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {d.label || (devicePanel==='mic' ? '마이크' : '스피커') + ' ' + (d.deviceId.slice(0,4))}
                </span>
              </div>
            ))}
            {devicePanel === 'speaker' && (
              <div style={{ padding:'8px 14px 4px', borderTop:'.5px solid rgba(255,255,255,0.08)', marginTop:4 }}>
                <div style={{ fontSize:10, color:'rgba(255,255,255,0.4)', marginBottom:6 }}>볼륨</div>
                <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                  <svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="1.7" strokeLinecap="round">
                    <polygon points="3,6 7,6 13,1 13,19 7,14 3,14" fill="rgba(255,255,255,.1)"/>
                  </svg>
                  <input type="range" min="0" max="100" value={speakerVol}
                    onChange={e => setSpeakerVol(Number(e.target.value))}
                    style={{ flex:1, accentColor:'#6366f1', height:4 }}/>
                  <span style={{ fontSize:10, color:'rgba(255,255,255,0.5)', minWidth:26 }}>{speakerVol}%</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── 모바일 볼륨 슬라이더 ── */}
        {isMobileOrTablet && (
          <div style={{ padding:'0 24px 6px', display:'flex', alignItems:'center', gap:8, flexShrink:0 }}>
            <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.7" strokeLinecap="round">
              <polygon points="3,6 7,6 13,1 13,19 7,14 3,14" fill="rgba(255,255,255,.08)"/>
            </svg>
            <input type="range" min="0" max="100" value={speakerVol}
              onChange={e => setSpeakerVol(Number(e.target.value))}
              style={{ flex:1, accentColor:'#6366f1', height:4 }}/>
            <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.7" strokeLinecap="round">
              <polygon points="3,6 7,6 13,1 13,19 7,14 3,14" fill="rgba(255,255,255,.08)"/>
              <path d="M16 6a5 5 0 010 8"/>
            </svg>
            <span style={{ fontSize:10, color:'rgba(255,255,255,0.35)', minWidth:28 }}>{speakerVol}%</span>
          </div>
        )}

        {/* ── 컨트롤 바 ── */}
        <div onClick={() => devicePanel && setDevicePanel(null)}
          style={{ padding:'10px 16px 16px', display:'flex', justifyContent:'center', gap:12, flexShrink:0, borderTop:'.5px solid rgba(255,255,255,0.05)' }}>

          {/* 마이크 */}
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:4 }}>
            <div style={{ position:'relative' }}>
              <button onClick={toggleAudio} style={{ width:46, height:46, borderRadius:'50%',
                background: audioOn ? 'rgba(255,255,255,0.08)' : 'rgba(239,68,68,0.2)',
                border: audioOn ? '.5px solid rgba(255,255,255,0.12)' : '.5px solid rgba(239,68,68,0.45)',
                cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
                {audioOn
                  ? <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="1.7" strokeLinecap="round"><path d="M10 2a3 3 0 013 3v5a3 3 0 01-6 0V5a3 3 0 013-3z"/><path d="M4 10a6 6 0 0012 0M10 17v2"/></svg>
                  : <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="#f87171" strokeWidth="1.7" strokeLinecap="round"><path d="M10 2a3 3 0 013 3v2M7 7v3a3 3 0 005.9.7M4 4l12 12"/><path d="M4 10a6 6 0 0010.6 3.9M10 17v2"/></svg>
                }
              </button>
              {!isMobileOrTablet && devices.mics.length > 1 && (
                <button onClick={e => { e.stopPropagation(); setDevicePanel(p => p==='mic' ? null : 'mic') }}
                  style={{ position:'absolute', top:-4, right:-4, width:16, height:16, borderRadius:'50%',
                    background: devicePanel==='mic' ? '#6366f1' : 'rgba(99,102,241,0.6)',
                    border:'none', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
                  <svg width="8" height="8" viewBox="0 0 10 10" fill="white"><path d="M2 3l3 4 3-4"/></svg>
                </button>
              )}
            </div>
            <div style={{ fontSize:8, color: audioOn ? 'rgba(255,255,255,0.4)' : '#f87171' }}>마이크</div>
          </div>

          {/* 종료 */}
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:4 }}>
            <button onClick={hangup} style={{ width:50, height:50, borderRadius:'50%', background:'#e53935', border:'none', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="white" stroke="none">
                <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08c-.18-.17-.29-.42-.29-.7 0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28-.79-.73-1.68-1.36-2.66-1.85-.33-.16-.56-.51-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/>
              </svg>
            </button>
            <div style={{ fontSize:8, color:'rgba(255,255,255,0.5)' }}>종료</div>
          </div>

          {/* 스피커 */}
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:4 }}>
            <div style={{ position:'relative' }}>
              <button onClick={() => !isMobileOrTablet && setDevicePanel(p => p==='speaker' ? null : 'speaker')}
                style={{ width:46, height:46, borderRadius:'50%',
                  background: devicePanel==='speaker' ? 'rgba(99,102,241,0.2)' : 'rgba(255,255,255,0.08)',
                  border: devicePanel==='speaker' ? '.5px solid rgba(99,102,241,0.5)' : '.5px solid rgba(255,255,255,0.12)',
                  cursor: isMobileOrTablet ? 'default' : 'pointer',
                  display:'flex', alignItems:'center', justifyContent:'center' }}>
                <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="1.7" strokeLinecap="round">
                  <polygon points="3,6 7,6 13,1 13,19 7,14 3,14" fill="rgba(255,255,255,.15)"/>
                  <path d="M16 6a5 5 0 010 8"/>
                </svg>
              </button>
              {!isMobileOrTablet && devices.speakers.length > 1 && (
                <button onClick={e => { e.stopPropagation(); setDevicePanel(p => p==='speaker' ? null : 'speaker') }}
                  style={{ position:'absolute', top:-4, right:-4, width:16, height:16, borderRadius:'50%',
                    background: devicePanel==='speaker' ? '#6366f1' : 'rgba(99,102,241,0.6)',
                    border:'none', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
                  <svg width="8" height="8" viewBox="0 0 10 10" fill="white"><path d="M2 3l3 4 3-4"/></svg>
                </button>
              )}
            </div>
            <div style={{ fontSize:8, color:'rgba(255,255,255,0.4)' }}>
              {isMobileOrTablet ? '볼륨' : '스피커'}
            </div>
          </div>

          {/* [FIX 2026-05-08 v6] 영상 토글 — 같은 화면 안에서 카메라 ON/OFF 양방향 */}
          {/*   기존 onSwitchVideo (영상 전용 화면으로 swap) 제거 */}
          {/*   videoOn=true → 영상 모드 레이아웃 자동 전환 (여기 컨트롤만, 화면은 위 영상 영역) */}
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:4 }}>
            <button onClick={toggleVideo}
              title={videoOn ? '영상 끄기' : '영상 켜기'}
              style={{ width:46, height:46, borderRadius:'50%', cursor:'pointer',
                display:'flex', alignItems:'center', justifyContent:'center',
                background: videoOn ? 'rgba(34,197,94,0.18)' : 'rgba(255,255,255,0.08)',
                border: videoOn ? '.5px solid rgba(34,197,94,0.45)' : '.5px solid rgba(255,255,255,0.12)',
                transition:'background .15s' }}>
              {videoOn
                ? <Video size={17} color="#6ee7b7" strokeWidth={1.7}/>
                : <VideoOff size={17} color="rgba(255,255,255,0.7)" strokeWidth={1.7}/>
              }
            </button>
            <div style={{ fontSize:8, color: videoOn ? '#6ee7b7' : 'rgba(255,255,255,0.5)' }}>
              {videoOn ? '영상 끄기' : '영상 켜기'}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}