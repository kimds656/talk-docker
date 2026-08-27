// 경로: client/src/components/chat/VideoCallInline.livekit.jsx
// 기능: VideoCallInline 의 LiveKit 버전 (Phase A2 — 1:1 변환본)
//
// 원본 VideoCallInline.jsx 와의 변경점:
//
//  [제거 — WebRTC P2P 엔진]
//    - ICE_SERVERS 상수
//    - useLocalVAD 훅 (Web AudioContext VAD)
//    - peers, pendingIce, localStream(getUserMedia), rawMicStream, gainNode, audioCtx, origAudioTrack 모든 ref
//    - createPeer 콜백
//    - signal({ event:'offer'/'answer'/'ice'/'join'/'speaking_start'/'speaking_stop'/'mute_state' })
//    - handleWsMessage 의 RTC 케이스
//    - changeCamera/changeMic 의 트랙 수동 교체 코드
//
//  [추가 — LiveKit]
//    - lkRoomRef: LiveKit Room 인스턴스
//    - joinLivekitRoom({ audio:true, video:true })
//    - leaveLivekitRoom() 종료 시 퇴장
//    - RoomEvent → state 매핑 (audio + video 둘 다)
//    - room.switchActiveDevice() 로 마이크/카메라/스피커 변경
//    - room.localParticipant.setMicrophoneEnabled() / setCameraEnabled()
//
//  [유지 — 100%]
//    - 모든 UI / UX (헤더, 참여자바, speaker/grid 뷰, 컨트롤바, 종료오버레이, 장치패널, 녹음진행바, 모바일 볼륨)
//    - RemoteTile / MyTile 컴포넌트 (정의 유지 — 추후 영상 그리드 활용 가능)
//    - WS 앱레벨 이벤트 (call_reject / no_answer / switch_to_voice / switch_to_video / end_all)
//    - signal({ event:'leave' / 'switch_to_voice' }) — 서버 bookkeeping
//    - 녹음 (toggleRecording) — remoteStreams + localStream 기반, 그대로 동작
//    - props 인터페이스 (room, user, ws, ringtone, onClose, onSwitchVoice, onRetry,
//                      elapsed, fmtElapsed, onCallRecord, minimized)

import { useEffect, useRef, useState, useCallback } from 'react'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import useStore from '../../store/useStore'
import {
  joinLivekitRoom,
  leaveLivekitRoom,
  setMicEnabled,
  setCameraEnabled,
  switchMicDevice,
  switchCameraDevice,
  switchSpeakerDevice,
  trackToStream,
  getLocalAudioStream,
  isParticipantMuted,
} from '../../utils/livekit'

const MAX_PARTICIPANTS = 6
const VC_PAL = ['#0f766e','#1e40af','#4c1d95','#065f46','#7c2d12','#1e3a5f','#92400e']
const tileColor = (id) => VC_PAL[Math.abs([...String(id||'')].reduce((a,c)=>a+c.charCodeAt(0),0)) % VC_PAL.length]
const initial = (n) => (n||'?').charAt(0).toUpperCase()

// ── 작은 비디오 element — stream 변경 시 srcObject 자동 동기화 ──
function VideoEl({ stream, isLocal = false, style }) {
  const ref = useRef(null)
  useEffect(() => {
    if (ref.current && stream) ref.current.srcObject = stream
  }, [stream])
  return (
    <video ref={ref} autoPlay playsInline muted={isLocal}
      style={{ width:'100%', height:'100%', objectFit:'cover', ...style }} />
  )
}

// ── 원격 비디오 타일 ──
function RemoteTile({ uid, stream, name, muted, avatarUrl, isSpeaking }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!ref.current || !stream) return
    ref.current.srcObject = stream
    const t = setTimeout(() => ref.current?.play().catch(()=>{}), 50)
    return () => clearTimeout(t)
  }, [stream])
  return (
    <div style={{
      borderRadius:10, background:'#0f1829', overflow:'hidden', position:'relative',
      border: isSpeaking ? '2px solid rgba(34,197,94,0.7)' : '1.5px solid rgba(255,255,255,0.08)',
      display:'flex', alignItems:'center', justifyContent:'center',
    }}>
      {stream?.getVideoTracks().length > 0
        ? <video ref={ref} autoPlay playsInline style={{ width:'100%', height:'100%', objectFit:'cover', position:'absolute', inset:0 }} />
        : <div style={{ width:52, height:52, borderRadius:'50%', background:tileColor(uid), display:'flex', alignItems:'center', justifyContent:'center', fontSize:20, fontWeight:700, color:'#fff' }}>
            {avatarUrl ? <img src={avatarUrl} style={{ width:'100%', height:'100%', borderRadius:'50%', objectFit:'cover' }} alt="" /> : initial(name)}
          </div>
      }
      <div style={{ position:'absolute', bottom:0, left:0, right:0, padding:'4px 7px', background:'rgba(0,0,0,0.6)', display:'flex', alignItems:'center', gap:5 }}>
        {muted && <div style={{ width:14, height:14, borderRadius:'50%', background:'#ef4444', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
          <svg width="8" height="8" viewBox="0 0 10 10" fill="white"><line x1="1" y1="1" x2="9" y2="9" stroke="white" strokeWidth="1.5"/></svg>
        </div>}
        <span style={{ fontSize:10, fontWeight:600, color:'#fff', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{name||'참가자'}</span>
        {isSpeaking && <div style={{ width:5, height:5, borderRadius:'50%', background:'#22c55e', marginLeft:'auto', animation:'vcpulse 1s infinite' }}/>}
      </div>
    </div>
  )
}

// ── 내 카메라 비디오 ──
function MyTile({ stream, name, videoOn, audioOn, avatarUrl }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!ref.current) return
    ref.current.srcObject = stream || null
  }, [stream])
  return (
    <div style={{
      borderRadius:10, background:'#0f1829', overflow:'hidden', position:'relative',
      border:'2px solid #3b82f6', display:'flex', alignItems:'center', justifyContent:'center',
    }}>
      <div style={{ position:'absolute', top:0, left:0, right:0, height:2, background:'#3b82f6' }}/>
      {videoOn && stream?.getVideoTracks().length > 0
        ? <video ref={ref} autoPlay playsInline muted style={{ width:'100%', height:'100%', objectFit:'cover', position:'absolute', inset:0 }} />
        : <div style={{ width:52, height:52, borderRadius:'50%', background:'#1e40af', display:'flex', alignItems:'center', justifyContent:'center', fontSize:20, fontWeight:700, color:'#fff', overflow:'hidden' }}>
            {avatarUrl
              ? <img src={avatarUrl} alt={name} style={{ width:'100%', height:'100%', objectFit:'cover', borderRadius:'50%' }} onError={e=>{e.target.style.display='none'}} />
              : initial(name)}
          </div>
      }
      <div style={{ position:'absolute', bottom:0, left:0, right:0, padding:'4px 7px', background:'rgba(30,64,175,0.75)', display:'flex', alignItems:'center', gap:5 }}>
        {!audioOn && <div style={{ width:14, height:14, borderRadius:'50%', background:'#ef4444', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
          <svg width="8" height="8" viewBox="0 0 10 10" fill="white"><line x1="1" y1="1" x2="9" y2="9" stroke="white" strokeWidth="1.5"/></svg>
        </div>}
        <span style={{ fontSize:10, fontWeight:600, color:'#fff' }}>{name}</span>
        <div style={{ marginLeft:'auto', padding:'1px 6px', borderRadius:10, background:'#1d4ed8', fontSize:8, color:'#bfdbfe', fontWeight:700 }}>나</div>
      </div>
    </div>
  )
}

export default function VideoCallInline({
  room, user, ws,
  ringtone,
  onClose,
  onSwitchVoice,
  onRetry,
  elapsed,
  fmtElapsed,
  onCallRecord,
  minimized = false,
}) {
  const myId = user?.id || user?.username
  const { isMobile, isMobileOrTablet } = useBreakpoint()
  const [devices,         setDevices]         = useState({ mics:[], speakers:[], cameras:[] })
  const [activeMicId,     setActiveMicId]     = useState('')
  const [activeSpeakerId, setActiveSpeakerId] = useState('')
  const [activeCameraId,  setActiveCameraId]  = useState('')
  const [speakerVol,      setSpeakerVol]      = useState(80)
  const [devicePanel,     setDevicePanel]     = useState(null) // null|'mic'|'speaker'|'camera'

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
    setActiveMicId(deviceId); setDevicePanel(null)
    try {
      await switchMicDevice(lkRoomRef.current, deviceId)
      // 로컬 스트림 ref 갱신 (녹음용)
      localStreamRef.current = getLocalAudioStream(lkRoomRef.current)
    } catch(e) { console.warn('[마이크 변경]', e) }
  }

  // 카메라 장치 변경 — LiveKit switchActiveDevice
  const changeCamera = async (deviceId) => {
    setActiveCameraId(deviceId); setDevicePanel(null)
    try {
      await switchCameraDevice(lkRoomRef.current, deviceId)
    } catch(e) { console.warn('[카메라 변경]', e) }
  }

  // 스피커 장치 변경 — LiveKit switchActiveDevice + setSinkId 백업
  const changeSpeaker = async (deviceId) => {
    setActiveSpeakerId(deviceId); setDevicePanel(null)
    try {
      await switchSpeakerDevice(lkRoomRef.current, deviceId)
    } catch {}
    // 등록된 audio/video 엘리먼트에도 직접 적용 (방어적)
    const els = document.querySelectorAll('audio[data-vc-audio], video[data-vc-audio]')
    for (const el of els) {
      if (el.setSinkId) try { await el.setSinkId(deviceId) } catch {}
    }
  }

  const myName      = user?.username || user?.displayName || '나'
  const myAvatarUrl = user?.avatarUrl

  // ── LiveKit refs ──
  const lkRoomRef        = useRef(null)
  const localStreamRef   = useRef(null)   // 로컬 audio MediaStream (녹음용)
  const everConnectedRef = useRef(false)
  const hangupRef        = useRef(null)

  // ── State ──
  const [audioOn,       setAudioOn]       = useState(true)
  const [videoOn,       setVideoOn]       = useState(true)
  const [hasVideo,      setHasVideo]      = useState(false)
  const [localVideoStream, setLocalVideoStream] = useState(null)  // ★ 본인 카메라 영상 표시용
  const [remoteStreams, setRemoteStreams] = useState({})
  const [activeSpeaker, setActiveSpeaker] = useState(null)
  const [callWaiting,   setCallWaiting]   = useState(null)
  const preventLeaveRef = useRef(false)
  const pendingHangupRef = useRef(null)
  const [callEndState,  setCallEndState]  = useState(null)
  const [remoteEndCountdown, setRemoteEndCountdown] = useState(null)
  const [recording,     setRecording]     = useState(false)
  const [recDuration,   setRecDuration]   = useState(0)
  const recDurationRef  = useRef(0)
  const [recUploadState, setRecUploadState] = useState(null)
  const recMediaRef     = useRef(null)
  const recChunksRef    = useRef([])
  const recAudioCtxRef  = useRef(null)
  const recDestRef      = useRef(null)
  const recTimerRef     = useRef(null)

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
      // ── RTC 시그널링 (offer/answer/ice/join/leave/speaking_*/mute_state) → LiveKit 이 처리하므로 무시 ──

      case 'call_reject':
        ringtone?.stop?.()
        setCallEndState({ type:'rejected', name: data.fromName || from })
        leaveLivekitRoom(lkRoomRef.current)
        lkRoomRef.current = null
        break

      case 'no_answer':
        ringtone?.stop?.()
        leaveLivekitRoom(lkRoomRef.current)
        lkRoomRef.current = null
        onClose()
        break

      case 'switch_to_voice':
        // 상대방이 음성통화로 전환 → 나도 자동 전환
        preventLeaveRef.current = true
        leaveLivekitRoom(lkRoomRef.current)
        lkRoomRef.current = null
        onSwitchVoice?.()
        break

      case 'switch_to_video':
        // 이미 영상통화 중인 상태에서 다시 switch_to_video → 무시
        break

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
  }, [room?.id, onClose, onSwitchVoice, ringtone])

  // ── video_invite 수신 → 통화 대기 알림 ──
  useEffect(() => {
    const handler = (e) => {
      const m = e.detail; if (!m) return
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
      localStreamRef.current = null
      await leaveLivekitRoom(lkRoomRef.current)
      lkRoomRef.current = null
    }

    // 녹취 중이면 stop() → onstop 콜백 끝에서 doCleanup 호출
    if (recMediaRef.current && recMediaRef.current.state !== 'inactive') {
      pendingHangupRef.current = doCleanup
      recMediaRef.current.stop()
      clearInterval(recTimerRef.current)
    } else {
      doCleanup()
    }

    const isWaiting = !everConnectedRef.current
    signal({ event:'leave' })   // 서버 bookkeeping
    onCallRecord?.('video', isWaiting ? 0 : elapsed, isWaiting ? 'cancelled' : 'ended')
    onClose()
  }, [signal, elapsed, onCallRecord, onClose])

  const doClose = useCallback((endState) => {
    if (endState?.type === 'remote_ended') {
      onCallRecord?.('video', elapsed, 'ended')
    }
    onClose()
  }, [onClose, elapsed, onCallRecord])

  useEffect(() => { hangupRef.current = hangup }, [hangup])

  // ── remote_ended: 3초 카운트다운 후 자동 종료 ──
  useEffect(() => {
    if (callEndState?.type !== 'remote_ended') return
    setRemoteEndCountdown(3)
    const tick = setInterval(() => {
      setRemoteEndCountdown(prev => {
        if (prev <= 1) {
          clearInterval(tick)
          doClose(callEndState)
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

  // ── 카메라 토글 — LiveKit setCameraEnabled + 본인 영상 stream 갱신 ──
  const toggleVideo = async () => {
    const next = !videoOn
    setVideoOn(next)
    try {
      await setCameraEnabled(lkRoomRef.current, next)
      if (next) {
        // 카메라 ON — 새 트랙으로 stream 갱신 (LiveKit 발행 후 트랙 추출)
        const pub = lkRoomRef.current?.localParticipant.videoTrackPublications.values().next().value
        if (pub?.track?.mediaStreamTrack) {
          setLocalVideoStream(new MediaStream([pub.track.mediaStreamTrack]))
        }
      } else {
        // 카메라 OFF — stream 제거 → 아바타로 fallback
        setLocalVideoStream(null)
      }
    } catch(e) { console.warn('[카메라 토글]', e) }
  }

  // ── 녹음 토글 — 전원 오디오 믹스 ──
  const toggleRecording = async () => {
    if (recording) {
      if (recMediaRef.current && recMediaRef.current.state !== 'inactive') { recMediaRef.current.stop() }
      clearInterval(recTimerRef.current)
      recAudioCtxRef.current?.close().catch(()=>{}); recAudioCtxRef.current = null
      recDestRef.current = null
      setRecording(false)
      return
    }
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      await ctx.resume(); recAudioCtxRef.current = ctx
      const dest = ctx.createMediaStreamDestination()
      const my = localStreamRef.current?.getAudioTracks()[0]
      if (my) ctx.createMediaStreamSource(new MediaStream([my])).connect(dest)
      else console.warn('[녹취] 내 마이크 없음 — 상대방 소리만 녹취합니다')

      // 상대방 오디오 (현재 연결된 스트림)
      const connectedRemoteIds = new Set()
      Object.entries(remoteStreams).forEach(([id, { stream }]) => {
        const at = stream?.getAudioTracks()[0]
        if (at) {
          ctx.createMediaStreamSource(new MediaStream([at])).connect(dest)
          connectedRemoteIds.add(id)
        }
      })

      // 마이크 + 상대방 둘 다 없으면 silent oscillator
      if (!my && connectedRemoteIds.size === 0) {
        console.warn('[녹취] 현재 오디오 없음 — silent 노드로 시작')
        const osc = ctx.createOscillator()
        const silentGain = ctx.createGain()
        silentGain.gain.value = 0
        osc.connect(silentGain); silentGain.connect(dest); osc.start()
      }

      recDestRef.current = dest
      const mimeType = ['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/webm'].find(m=>MediaRecorder.isTypeSupported(m)) || ''
      const mr = new MediaRecorder(new MediaStream(dest.stream.getAudioTracks()), mimeType ? { mimeType } : {})
      recChunksRef.current = []
      mr.ondataavailable = e => { if (e.data?.size > 0) recChunksRef.current.push(e.data) }
      mr.onstop = async () => {
        const ext = mimeType.includes('ogg') ? 'ogg' : 'webm'
        const blob = new Blob(recChunksRef.current, { type: mimeType || 'audio/webm' })
        if (!blob.size) return
        const now = new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')
        const fileName = `녹취_${room?.name||'영상통화'}_${now}.${ext}`

        setRecUploadState('uploading')
        try {
          const formData = new FormData()
          formData.append('file', blob, fileName)
          formData.append('roomId',      room?.id || '')
          formData.append('durationSec', recDurationRef.current || 0)
          formData.append('startedAt',   new Date(Date.now() - (recDurationRef.current||0)*1000).toISOString())
          formData.append('ownerOnly', 'true')
          formData.append('participants', JSON.stringify([
            { id: user?.id, username: user?.username || myName },
            ...Array.from(lkRoomRef.current?.remoteParticipants?.values() || []).map(p => ({
              id: p.identity, username: p.name || '참가자'
            }))
          ]))
          const token = localStorage.getItem('at_token') || ''
          const resp = await fetch('/talk/api/recordings/upload', {
            method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: formData,
          })
          if (resp.ok) {
            const data = await resp.json()
            const saved = data.recording
            setRecUploadState('done')
            setTimeout(() => setRecUploadState(null), 3000)
            if (saved?.id) {
              fetch(`/talk/api/recordings/${saved.id}/share`, {
                method: 'POST',
                headers: { 'Content-Type':'application/json', Authorization:`Bearer ${token}` },
                body: JSON.stringify({ roomId: room?.id || null, ownerOnly: true }),
              }).then(r => {
                if (!r.ok) r.json().catch(()=>({})).then(e => console.error('[녹취 share 실패]', r.status, e?.detail || e?.error || e))
              }).catch(e => console.warn('[녹취 share 네트워크 오류]', e))
            }
          } else {
            setRecUploadState('error')
            setTimeout(() => setRecUploadState(null), 3000)
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a'); a.href=url; a.download=fileName
            document.body.appendChild(a); a.click(); document.body.removeChild(a)
            setTimeout(()=>URL.revokeObjectURL(url), 5000)
            console.warn('[녹취] 서버 저장 실패 → 로컬 폴백')
          }
        } catch(e) {
          setRecUploadState('error')
          setTimeout(() => setRecUploadState(null), 3000)
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a'); a.href=url; a.download=fileName
          document.body.appendChild(a); a.click(); document.body.removeChild(a)
          setTimeout(()=>URL.revokeObjectURL(url), 5000)
          console.warn('[녹취] 서버 연결 실패 → 로컬 폴백', e)
        }
        if (pendingHangupRef.current) {
          pendingHangupRef.current()
          pendingHangupRef.current = null
        }
        recAudioCtxRef.current?.close().catch(()=>{})
        recAudioCtxRef.current = null
        setRecording(false)
      }
      mr.start(1000); recMediaRef.current = mr
      setRecording(true); setRecDuration(0); recDurationRef.current = 0
      recTimerRef.current = setInterval(() => {
        recDurationRef.current += 1
        setRecDuration(d => d + 1)
      }, 1000)
    } catch(e) { console.warn('[video-rec]', e) }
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
          video:  true,

          onParticipantConnected: (p) => {
            if (cancelled) return
            console.log('[📹 VideoCallInline-LK ParticipantConnected]', p.identity)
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
            console.log('[📹 VideoCallInline-LK ParticipantDisconnected]', p.identity)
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
            // audio/video 둘 다 처리
            if (track.kind === 'audio' || track.kind === 'video') {
              everConnectedRef.current = true
              ringtone?.stop?.()
              setRemoteStreams(prev => {
                const cur = prev[participant.identity] || {}
                // 기존 stream 이 있으면 트랙 추가, 없으면 새로 생성
                let ms = cur.stream
                if (ms) {
                  // 같은 종류 트랙 있으면 제거 후 추가
                  ms.getTracks().filter(t => t.kind === track.kind).forEach(t => ms.removeTrack(t))
                  ms.addTrack(track.mediaStreamTrack)
                } else {
                  ms = trackToStream(track)
                }
                return {
                  ...prev,
                  [participant.identity]: {
                    ...cur,
                    stream: ms,
                    name: participant.name || cur.name || '참가자',
                    avatarUrl: cur.avatarUrl || null,
                    muted: isParticipantMuted(participant),
                  }
                }
              })
            }
          },

          onTrackUnsubscribed: (track, participant) => {
            if (cancelled) return
            if (track.kind === 'audio' || track.kind === 'video') {
              setRemoteStreams(prev => {
                const cur = prev[participant.identity]
                if (!cur || !cur.stream) return prev
                cur.stream.getTracks()
                  .filter(t => t.kind === track.kind)
                  .forEach(t => cur.stream.removeTrack(t))
                return { ...prev, [participant.identity]: { ...cur } }
              })
            }
          },

          onActiveSpeakersChanged: (speakers) => {
            if (cancelled) return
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
            console.log('[📹 VideoCallInline-LK connection state]', state)
          },

          onDisconnected: (reason) => {
            if (cancelled) return
            console.log('[📹 VideoCallInline-LK disconnected]', reason)
          },
        })

        if (cancelled) {
          await leaveLivekitRoom(lkRoom)
          return
        }

        lkRoomRef.current = lkRoom
        // 로컬 audio MediaStream 추출 (녹음용)
        localStreamRef.current = getLocalAudioStream(lkRoom)

        // 비디오 발행 성공 여부 확인
        const hasVideoTrack = lkRoom.localParticipant.videoTrackPublications.size > 0
        setHasVideo(hasVideoTrack)
        setVideoOn(hasVideoTrack)

        // ★ 본인 카메라 stream 설정 (영상 화면 표시용)
        if (hasVideoTrack) {
          const pub = lkRoom.localParticipant.videoTrackPublications.values().next().value
          if (pub?.track?.mediaStreamTrack) {
            setLocalVideoStream(new MediaStream([pub.track.mediaStreamTrack]))
          }
        }

        console.log('[📹 VideoCallInline-LK joined]', { roomId: room?.id, hasVideo: hasVideoTrack })
      } catch (e) {
        console.error('[📹 VideoCallInline-LK join 실패]', e)
        if (!cancelled) {
          setCallEndState({ type:'rejected', name: '연결 실패' })
        }
      }
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.id])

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

  // ────────────────────────────────────────────────────
  // ▼▼▼ 이하 렌더링 — 원본과 동일 ▼▼▼
  // ────────────────────────────────────────────────────

  const remoteEntries = Object.entries(remoteStreams)
  const speakerId = activeSpeaker
  const total = 1 + remoteEntries.length

  const [viewMode, setViewMode] = useState('speaker')

  const focusEntry = speakerId
    ? [speakerId, remoteStreams[speakerId] || {}]
    : remoteEntries.length > 0 ? remoteEntries[0] : null

  const gridCols = total <= 2 ? '1fr 1fr' : total <= 4 ? '1fr 1fr' : 'repeat(3,1fr)'

  return (
    <div style={{ position:'absolute', inset:0, background:'#08080f',
      display: minimized ? 'none' : 'flex',
      flexDirection:'column', borderRadius:'inherit', overflow:'hidden', zIndex:100 }}>
      <style>{`
        @keyframes vcpulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.5;transform:scale(.8)}}
        @keyframes vcring{0%{transform:scale(1);opacity:.5}70%{transform:scale(1.5);opacity:0}100%{opacity:0}}
        @keyframes vcspeakbar{0%,100%{height:3px}50%{height:12px}}
      `}</style>

      {/* ── 종료/거절 오버레이 ── */}
      {callEndState && (
        <div style={{ position:'absolute', inset:0, zIndex:50, background:'rgba(8,8,15,0.94)',
          display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:10 }}>
          <div style={{ width:52, height:52, borderRadius:'50%',
            background: callEndState.type==='rejected' ? 'rgba(239,68,68,0.15)' : 'rgba(255,255,255,0.07)',
            border: `1.5px solid ${callEndState.type==='rejected' ? 'rgba(239,68,68,0.4)' : 'rgba(255,255,255,0.15)'}`,
            display:'flex', alignItems:'center', justifyContent:'center' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
              stroke={callEndState.type==='rejected' ? '#f87171' : 'rgba(255,255,255,0.55)'}
              strokeWidth="2" strokeLinecap="round">
              <rect x="2" y="7" width="13" height="10" rx="2" opacity=".5"/>
              <path d="M15 10l4.5-2.6a.8.8 0 011.5.4v7.2a.8.8 0 01-1.5.4L15 14V10z" opacity=".5"/>
              <line x1="3" y1="3" x2="21" y2="21" strokeWidth="1.8"/>
            </svg>
          </div>
          <div style={{ fontSize:15, fontWeight:700, color: callEndState.type==='rejected' ? '#fca5a5' : 'rgba(255,255,255,0.8)' }}>
            {callEndState.type==='rejected' ? '영상통화 거절됨' : '영상통화 종료'}
          </div>
          <div style={{ fontSize:11, color:'rgba(255,255,255,0.38)', textAlign:'center' }}>
            {callEndState.type==='rejected'
              ? `${callEndState.name} 님이 거절했습니다`
              : callEndState.type==='remote_ended'
                ? `${callEndState.name} 님이 통화를 종료했습니다`
                : `통화 시간 ${fmtElapsed(callEndState.duration || 0)}`
            }
          </div>
          {callEndState.type === 'remote_ended' ? (
            <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:6, marginTop:6 }}>
              <div style={{ fontSize:11, color:'rgba(255,255,255,0.35)' }}>
                {remoteEndCountdown}초 후 자동으로 닫힙니다
              </div>
              <button onClick={() => { setRemoteEndCountdown(null); doClose(callEndState) }}
                style={{ padding:'7px 18px', borderRadius:20, fontSize:11, fontWeight:600, border:'none', cursor:'pointer',
                  background:'rgba(255,255,255,0.1)', color:'rgba(255,255,255,0.65)', fontFamily:'inherit' }}>지금 닫기</button>
            </div>
          ) : (
            <div style={{ display:'flex', gap:10, marginTop:6 }}>
              <button onClick={() => doClose(callEndState)}
                style={{ padding:'7px 18px', borderRadius:20, fontSize:11, fontWeight:600, border:'none', cursor:'pointer',
                  background:'rgba(255,255,255,0.1)', color:'rgba(255,255,255,0.65)', fontFamily:'inherit' }}>닫기</button>
              <button onClick={() => { doClose(callEndState); setTimeout(() => onRetry?.(), 100) }}
                style={{ padding:'7px 18px', borderRadius:20, fontSize:11, fontWeight:600, border:'none', cursor:'pointer',
                  background:'#265DA6', color:'#fff', fontFamily:'inherit' }}>다시 전화</button>
            </div>
          )}
          {/* 녹취 업로드 진행 */}
          {recUploadState && (
            <div style={{ width:'75%', marginTop:6 }}>
              {recUploadState === 'uploading' && (
                <div>
                  <div style={{ display:'flex', justifyContent:'space-between', marginBottom:3 }}>
                    <span style={{ fontSize:9, color:'rgba(255,255,255,0.4)' }}>녹취 저장 중...</span>
                  </div>
                  <div style={{ height:3, borderRadius:2, background:'rgba(255,255,255,0.08)', overflow:'hidden' }}>
                    <div style={{ height:'100%', borderRadius:2, background:'linear-gradient(90deg,#6366f1,#818cf8)',
                      animation:'vcrecProgress 1.4s ease-in-out infinite' }}/>
                  </div>
                  <style>{`@keyframes vcrecProgress{0%{width:0%;margin-left:0%}50%{width:60%;margin-left:20%}100%{width:0%;margin-left:100%}}`}</style>
                </div>
              )}
              {recUploadState === 'done' && (
                <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5, padding:'3px 8px',
                  borderRadius:7, background:'rgba(34,197,94,0.12)', border:'.5px solid rgba(34,197,94,0.25)' }}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                  <span style={{ fontSize:9.5, color:'#4ade80' }}>녹취 저장 완료</span>
                </div>
              )}
              {recUploadState === 'error' && (
                <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5, padding:'3px 8px',
                  borderRadius:7, background:'rgba(239,68,68,0.12)', border:'.5px solid rgba(239,68,68,0.25)' }}>
                  <span style={{ fontSize:9.5, color:'#f87171' }}>저장 실패 · 로컬 저장됨</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── 헤더 ── */}
      <div style={{ background:'rgba(0,0,0,0.45)', height:36, display:'flex', alignItems:'center',
        padding:'0 10px', gap:8, borderBottom:'.5px solid rgba(255,255,255,0.06)', flexShrink:0 }}>
        <span style={{ fontSize:11, color:'rgba(255,255,255,0.6)', fontWeight:600 }}>{room?.name}</span>
        <span style={{ fontSize:9, background:'rgba(99,102,241,0.18)', color:'#a5b4fc',
          border:'.5px solid rgba(99,102,241,0.35)', padding:'2px 7px', borderRadius:8 }}>영상통화</span>
        <span style={{ fontSize:9, color:'rgba(255,255,255,0.3)', fontVariantNumeric:'tabular-nums' }}>
          {fmtElapsed(elapsed)} · {total}명
        </span>
        {/* 뷰 탭 */}
        <div style={{ display:'flex', gap:3, marginLeft:'auto' }}>
          {[['speaker','발언자'],['grid','전체']].map(([k,l]) => (
            <button key={k} onClick={() => setViewMode(k)}
              style={{ padding:'2px 8px', borderRadius:6, border:'none', cursor:'pointer', fontFamily:'inherit',
                fontSize:9, fontWeight:500,
                background: viewMode===k ? '#6366f1' : 'rgba(255,255,255,0.08)',
                color: viewMode===k ? '#fff' : 'rgba(255,255,255,0.4)' }}>
              {l}
            </button>
          ))}
        </div>
        <button onClick={hangup}
          style={{ width:22, height:22, borderRadius:5, border:'.5px solid rgba(239,68,68,0.3)',
            background:'rgba(239,68,68,0.08)', color:'#f87171', cursor:'pointer',
            display:'flex', alignItems:'center', justifyContent:'center' }}>
          <svg width="9" height="9" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <line x1="12" y1="2" x2="2" y2="12"/><line x1="2" y1="2" x2="12" y2="12"/>
          </svg>
        </button>
      </div>

      {/* ── 상단 참여자 바 ── */}
      <div style={{ background:'rgba(0,0,0,0.3)', borderBottom:'.5px solid rgba(255,255,255,0.05)',
        padding:'5px 10px', display:'flex', gap:8, alignItems:'center', flexShrink:0,
        overflowX:'auto', scrollbarWidth:'none' }}>
        {/* 녹음 버튼 */}
        <button onClick={toggleRecording} style={{
          display:'flex', alignItems:'center', gap:5, flexShrink:0,
          background: recording ? 'rgba(239,68,68,0.18)' : 'rgba(255,255,255,0.07)',
          border: recording ? '.5px solid rgba(239,68,68,0.4)' : '.5px solid rgba(255,255,255,0.12)',
          borderRadius:12, padding:'3px 10px', color: recording ? '#fca5a5' : 'rgba(255,255,255,0.5)',
          fontSize:9, cursor:'pointer', fontFamily:'inherit' }}>
          <div style={{ width:5, height:5, borderRadius:'50%',
            background: recording ? '#ef4444' : 'rgba(255,255,255,0.35)',
            animation: recording ? 'vcpulse 1s ease-in-out infinite' : 'none' }}/>
          {recording ? `녹음 중 ${fmtElapsed(recDuration)}` : '통화 녹음'}
        </button>
        {/* 구분선 */}
        <div style={{ width:1, height:16, background:'rgba(255,255,255,0.1)', flexShrink:0 }}/>
        {/* 참여자 아이콘 */}
        {remoteEntries.map(([uid, { name, muted, avatarUrl }]) => (
          <div key={uid} style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:1, flexShrink:0 }}>
            <div style={{ position:'relative' }}>
              <div style={{ width:22, height:22, borderRadius:'50%', background: tileColor(uid),
                border: uid===speakerId ? '1.5px solid #6366f1' : '1px solid rgba(255,255,255,0.15)',
                display:'flex', alignItems:'center', justifyContent:'center', fontSize:8, fontWeight:700, color:'#fff', overflow:'hidden' }}>
                {avatarUrl ? <img src={avatarUrl} style={{ width:'100%', height:'100%', objectFit:'cover' }} alt="" /> : initial(name)}
              </div>
              <div style={{ position:'absolute', bottom:-1, right:-1, width:6, height:6, borderRadius:'50%',
                background: uid===speakerId ? '#6366f1' : muted ? '#ef4444' : '#22c55e', border:'1px solid #08080f' }}/>
            </div>
            <span style={{ fontSize:6, color:'rgba(255,255,255,0.3)' }}>{(name||'참가자').split(' ')[0]}</span>
          </div>
        ))}
      </div>

      {/* ── 메인 영역 ── */}
      <div style={{ flex:1, display:'flex', minHeight:0, padding:4, gap:4,
        ...(viewMode==='grid' ? {
          display:'grid',
          gridTemplateColumns: gridCols,
          gridTemplateRows: total <= 2 ? '1fr' : 'repeat(2, 1fr)',
        } : {}) }}>

        {viewMode === 'speaker' ? (
          /* 발언자 포커스 뷰 */
          <div style={{ flex:1, display:'flex', flexDirection:'column', gap:4, minWidth:0 }}>
            {/* 메인 포커스 — 영상 있으면 풀스크린, 없으면 중앙 아바타 */}
            <div style={{ flex:1, background:'#0d1220', borderRadius:8, position:'relative', overflow:'hidden' }}>
              {focusEntry ? (
                focusEntry[1].stream?.getVideoTracks().length > 0 ? (
                  /* ★ 영상 풀스크린 */
                  <>
                    <VideoEl stream={focusEntry[1].stream} style={{ borderRadius:8 }} />
                    {/* 좌하단 정보 배지 */}
                    <div style={{ position:'absolute', bottom:8, left:8, display:'flex', alignItems:'center', gap:6,
                      padding:'4px 10px', background:'rgba(0,0,0,0.6)', borderRadius:6 }}>
                      {speakerId === focusEntry[0] && (
                        <div style={{ display:'flex', gap:2, alignItems:'flex-end', height:9 }}>
                          {[0,.06,.12].map((d,i) => (
                            <div key={i} style={{ width:2, background:'#22c55e', borderRadius:1,
                              animation:`vcspeakbar .45s ease infinite ${d}s`, height:3 }}/>
                          ))}
                        </div>
                      )}
                      <span style={{ fontSize:11, color:'#fff', fontWeight:500 }}>{focusEntry[1].name||'참가자'}</span>
                      {focusEntry[1].muted && (
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2.5" strokeLinecap="round">
                          <line x1="1" y1="1" x2="23" y2="23"/>
                          <path d="M9 9v3a3 3 0 005.12 2.12M15 9.34V4a3 3 0 00-5.94-.6"/>
                        </svg>
                      )}
                    </div>
                  </>
                ) : (
                  /* 영상 없음 — 큰 원형 아바타 (기존 디자인) */
                  <div style={{ position:'absolute', inset:0, display:'flex', flexDirection:'column',
                    alignItems:'center', justifyContent:'center', gap:10 }}>
                    <div style={{ position:'relative', width:100, height:100, display:'flex', alignItems:'center', justifyContent:'center' }}>
                      {speakerId === focusEntry[0] && (
                        <>
                          <div style={{ position:'absolute', inset:0, borderRadius:'50%', border:'1.5px solid rgba(99,102,241,.4)', animation:'vcring 2s ease infinite' }}/>
                          <div style={{ position:'absolute', inset:-8, borderRadius:'50%', border:'1px solid rgba(99,102,241,.2)', animation:'vcring 2s ease infinite .5s' }}/>
                        </>
                      )}
                      <div style={{ width:72, height:72, borderRadius:'50%', background: tileColor(focusEntry[0]),
                        border: speakerId===focusEntry[0] ? '2px solid #6366f1' : '2px solid rgba(255,255,255,0.15)',
                        display:'flex', alignItems:'center', justifyContent:'center', fontSize:26, fontWeight:700, color:'#fff',
                        overflow:'hidden' }}>
                        {focusEntry[1].avatarUrl
                          ? <img src={focusEntry[1].avatarUrl} style={{ width:'100%', height:'100%', objectFit:'cover' }} alt="" />
                          : initial(focusEntry[1].name||'참가자')
                        }
                      </div>
                    </div>
                    <div style={{ fontSize:14, fontWeight:600, color:'#fff' }}>{focusEntry[1].name||'참가자'}</div>
                    {speakerId===focusEntry[0] ? (
                      <div style={{ display:'flex', gap:3, alignItems:'flex-end', height:14 }}>
                        {[0,.06,.12,.18,.1].map((d,i) => (
                          <div key={i} style={{ width:3, background:'#6366f1', borderRadius:2,
                            animation:`vcspeakbar .45s ease infinite ${d}s`, height:3 }}/>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize:10, color:'rgba(255,255,255,0.3)' }}>
                        {focusEntry[1].muted ? '음소거' : '통화 중'}
                      </div>
                    )}
                  </div>
                )
              ) : (
                /* 연결 중 — 본인 카메라 또는 아바타 */
                <div style={{ position:'absolute', inset:0, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:8 }}>
                  <div style={{ position:'relative', width:90, height:90, display:'flex', alignItems:'center', justifyContent:'center' }}>
                    <div style={{ position:'absolute', inset:0, borderRadius:'50%', border:'1.5px solid rgba(99,102,241,0.35)', animation:'vcring 2.5s ease infinite' }}/>
                    <div style={{ width:60, height:60, borderRadius:'50%', background:'#1e40af',
                      display:'flex', alignItems:'center', justifyContent:'center', fontSize:20, fontWeight:700, color:'#fff', overflow:'hidden' }}>
                      {videoOn && localVideoStream
                        ? <VideoEl stream={localVideoStream} isLocal />
                        : initial(myName)
                      }
                    </div>
                  </div>
                  <div style={{ display:'flex', alignItems:'center', gap:5, padding:'4px 10px',
                    borderRadius:10, background:'rgba(99,102,241,0.1)', border:'.5px solid rgba(99,102,241,0.25)' }}>
                    <div style={{ width:5, height:5, borderRadius:'50%', background:'#6366f1', animation:'vcpulse 1s ease-in-out infinite' }}/>
                    <span style={{ fontSize:10, color:'#a5b4fc' }}>연결 중...</span>
                  </div>
                </div>
              )}
              {/* ★ 본인 카메라 PIP — 메인 영상 위 우하단 (Speaker 뷰 영상 모드에서만) */}
              {focusEntry && videoOn && localVideoStream && (
                <div style={{ position:'absolute', bottom:10, right:10, width:64, height:48,
                  background:'#0d1220', borderRadius:6, overflow:'hidden',
                  border:'1.5px solid #3b82f6', zIndex:5 }}>
                  <VideoEl stream={localVideoStream} isLocal style={{ borderRadius:6 }} />
                  <div style={{ position:'absolute', bottom:1, right:2, padding:'1px 4px', borderRadius:3,
                    background:'rgba(29,78,216,0.85)', fontSize:7, color:'#fff', fontWeight:700 }}>나</div>
                </div>
              )}
            </div>
            {/* 하단 썸네일 (2명 이상) */}
            {remoteEntries.length > 1 && (
              <div style={{ display:'flex', gap:4, padding:'0 4px', height:60, flexShrink:0 }}>
                {remoteEntries.map(([uid, {name, muted, avatarUrl, stream}]) => (
                  <div key={uid} onClick={() => {}}
                    style={{ flex:1, background:'#0d1220', borderRadius:6, position:'relative', overflow:'hidden',
                      border: uid===speakerId ? '1px solid rgba(99,102,241,0.6)' : '.5px solid rgba(255,255,255,0.06)',
                      cursor:'pointer', minWidth:0 }}>
                    {stream?.getVideoTracks().length > 0 ? (
                      <VideoEl stream={stream} style={{ borderRadius:6 }} />
                    ) : (
                      <div style={{ position:'absolute', inset:0, display:'flex', alignItems:'center', justifyContent:'center',
                        background: tileColor(uid) }}>
                        <div style={{ width:24, height:24, borderRadius:'50%', background:'rgba(0,0,0,0.25)',
                          display:'flex', alignItems:'center', justifyContent:'center', fontSize:10, fontWeight:700, color:'#fff', overflow:'hidden' }}>
                          {avatarUrl ? <img src={avatarUrl} style={{ width:'100%', height:'100%', objectFit:'cover' }} alt="" /> : initial(name)}
                        </div>
                      </div>
                    )}
                    {/* 이름 라벨 */}
                    <div style={{ position:'absolute', bottom:0, left:0, right:0, padding:'2px 5px',
                      background:'rgba(0,0,0,0.55)', display:'flex', alignItems:'center', gap:3 }}>
                      {muted && <div style={{ width:6, height:6, borderRadius:'50%', background:'#ef4444', flexShrink:0 }}/>}
                      <span style={{ fontSize:8, color:'#fff', fontWeight:500, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                        {(name||'참가자').split(' ')[0]}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* 전체 그리드 뷰 */
          <>
            {/* 내 타일 — 사각 영상 타일 */}
            <div style={{ background:'#0d1220', borderRadius:8, position:'relative', overflow:'hidden',
              border:'1.5px solid #3b82f6', minHeight:0 }}>
              {videoOn && localVideoStream ? (
                <VideoEl stream={localVideoStream} isLocal style={{ borderRadius:8 }} />
              ) : (
                <div style={{ position:'absolute', inset:0, display:'flex', alignItems:'center', justifyContent:'center', background:'#1e40af' }}>
                  <div style={{ width:44, height:44, borderRadius:'50%', background:'rgba(0,0,0,0.25)',
                    display:'flex', alignItems:'center', justifyContent:'center', fontSize:16, fontWeight:700, color:'#fff' }}>
                    {initial(myName)}
                  </div>
                </div>
              )}
              {/* 이름 + 나 라벨 */}
              <div style={{ position:'absolute', bottom:0, left:0, right:0, padding:'3px 7px',
                background:'rgba(30,64,175,0.7)', display:'flex', alignItems:'center', gap:5 }}>
                {!audioOn && <div style={{ width:10, height:10, borderRadius:'50%', background:'#ef4444', flexShrink:0,
                  display:'flex', alignItems:'center', justifyContent:'center' }}>
                  <svg width="6" height="6" viewBox="0 0 10 10" fill="white"><line x1="1" y1="1" x2="9" y2="9" stroke="white" strokeWidth="1.5"/></svg>
                </div>}
                <span style={{ fontSize:10, color:'#fff', fontWeight:500 }}>{myName}</span>
                <div style={{ marginLeft:'auto', padding:'1px 5px', borderRadius:8, background:'#1d4ed8', fontSize:7, color:'#bfdbfe', fontWeight:700 }}>나</div>
              </div>
            </div>
            {/* 원격 타일들 — 사각 영상 타일 */}
            {remoteEntries.map(([uid, {name, muted, avatarUrl, stream}]) => (
              <div key={uid} style={{ background:'#0d1220', borderRadius:8, position:'relative', overflow:'hidden',
                border: uid===speakerId ? '1.5px solid rgba(99,102,241,0.6)' : '.5px solid rgba(255,255,255,0.06)',
                minHeight:0 }}>
                {stream?.getVideoTracks().length > 0 ? (
                  <VideoEl stream={stream} style={{ borderRadius:8 }} />
                ) : (
                  <div style={{ position:'absolute', inset:0, display:'flex', alignItems:'center', justifyContent:'center', background: tileColor(uid) }}>
                    <div style={{ width:44, height:44, borderRadius:'50%', background:'rgba(0,0,0,0.25)',
                      display:'flex', alignItems:'center', justifyContent:'center', fontSize:16, fontWeight:700, color:'#fff', overflow:'hidden' }}>
                      {avatarUrl ? <img src={avatarUrl} style={{ width:'100%', height:'100%', objectFit:'cover' }} alt="" /> : initial(name)}
                    </div>
                  </div>
                )}
                {/* speaker indicator (좌상단) */}
                {uid===speakerId && (
                  <div style={{ position:'absolute', top:5, left:5, display:'flex', gap:2, alignItems:'flex-end', height:11,
                    padding:'3px 5px', background:'rgba(99,102,241,0.85)', borderRadius:4 }}>
                    {[0,.06,.12].map((d,i) => (
                      <div key={i} style={{ width:2, background:'#fff', borderRadius:1,
                        animation:`vcspeakbar .45s ease infinite ${d}s`, height:3 }}/>
                    ))}
                  </div>
                )}
                {/* 이름 + muted 라벨 (하단) */}
                <div style={{ position:'absolute', bottom:0, left:0, right:0, padding:'3px 7px',
                  background:'rgba(0,0,0,0.6)', display:'flex', alignItems:'center', gap:5 }}>
                  {muted && <div style={{ width:10, height:10, borderRadius:'50%', background:'#ef4444', flexShrink:0,
                    display:'flex', alignItems:'center', justifyContent:'center' }}>
                    <svg width="6" height="6" viewBox="0 0 10 10" fill="white"><line x1="1" y1="1" x2="9" y2="9" stroke="white" strokeWidth="1.5"/></svg>
                  </div>}
                  <span style={{ fontSize:10, color:'#fff', fontWeight:500, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                    {(name||'참가자').split(' ')[0]}
                  </span>
                </div>
              </div>
            ))}
          </>
        )}
      </div>

      {/* ── 장치 선택 팝업 (web only) ── */}
      {!isMobileOrTablet && devicePanel && (
        <div style={{ position:'absolute', bottom:78, left:'50%', transform:'translateX(-50%)',
          background:'#1a1a2e', border:'.5px solid rgba(255,255,255,0.15)', borderRadius:10,
          padding:'8px 0', minWidth:220, zIndex:200, boxShadow:'0 4px 24px rgba(0,0,0,0.6)' }}
          onClick={e => e.stopPropagation()}>
          <div style={{ fontSize:10, color:'rgba(255,255,255,0.4)', padding:'4px 14px 6px', fontWeight:600 }}>
            {devicePanel==='mic' ? '마이크' : devicePanel==='camera' ? '카메라' : '스피커'} 장치
          </div>
          {(devicePanel==='mic' ? devices.mics : devicePanel==='camera' ? devices.cameras : devices.speakers).map(d => (
            <div key={d.deviceId} onClick={() => devicePanel==='mic' ? changeMic(d.deviceId) : devicePanel==='camera' ? changeCamera(d.deviceId) : changeSpeaker(d.deviceId)}
              style={{ padding:'7px 14px', fontSize:11, cursor:'pointer',
                color:(devicePanel==='mic' ? activeMicId : devicePanel==='camera' ? activeCameraId : activeSpeakerId)===d.deviceId ? '#60a5fa' : 'rgba(255,255,255,0.75)',
                background:(devicePanel==='mic' ? activeMicId : devicePanel==='camera' ? activeCameraId : activeSpeakerId)===d.deviceId ? 'rgba(99,102,241,0.12)' : 'transparent',
                display:'flex', alignItems:'center', gap:6 }}>
              {(devicePanel==='mic' ? activeMicId : devicePanel==='camera' ? activeCameraId : activeSpeakerId)===d.deviceId && (
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg>
              )}
              <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                {d.label || (devicePanel==='mic'?'마이크':devicePanel==='camera'?'카메라':'스피커')+' '+(d.deviceId.slice(0,4))}
              </span>
            </div>
          ))}
          {devicePanel === 'speaker' && (
            <div style={{ padding:'8px 14px 4px', borderTop:'.5px solid rgba(255,255,255,0.08)', marginTop:4 }}>
              <div style={{ fontSize:10, color:'rgba(255,255,255,0.4)', marginBottom:6 }}>볼륨</div>
              <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                <svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="1.7" strokeLinecap="round"><polygon points="3,6 7,6 13,1 13,19 7,14 3,14" fill="rgba(255,255,255,.1)"/></svg>
                <input type="range" min="0" max="100" value={speakerVol} onChange={e => setSpeakerVol(Number(e.target.value))} style={{ flex:1, accentColor:'#6366f1', height:4 }}/>
                <span style={{ fontSize:10, color:'rgba(255,255,255,0.5)', minWidth:26 }}>{speakerVol}%</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── 모바일 볼륨 슬라이더 ── */}
      {isMobileOrTablet && (
        <div style={{ padding:'0 20px 6px', display:'flex', alignItems:'center', gap:8, flexShrink:0 }}>
          <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.7" strokeLinecap="round"><polygon points="3,6 7,6 13,1 13,19 7,14 3,14" fill="rgba(255,255,255,.08)"/></svg>
          <input type="range" min="0" max="100" value={speakerVol} onChange={e => setSpeakerVol(Number(e.target.value))} style={{ flex:1, accentColor:'#6366f1', height:4 }}/>
          <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.7" strokeLinecap="round"><polygon points="3,6 7,6 13,1 13,19 7,14 3,14" fill="rgba(255,255,255,.08)"/><path d="M16 6a5 5 0 010 8"/></svg>
          <span style={{ fontSize:10, color:'rgba(255,255,255,0.35)', minWidth:28 }}>{speakerVol}%</span>
        </div>
      )}

      {/* ── 컨트롤 바 ── */}
      <div onClick={() => devicePanel && setDevicePanel(null)}
        style={{ padding:'8px 14px 12px', display:'flex', justifyContent:'center', gap:10, flexShrink:0,
          background:'rgba(0,0,0,0.3)', borderTop:'.5px solid rgba(255,255,255,0.05)' }}>

        {/* 마이크 */}
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:3 }}>
          <div style={{ position:'relative' }}>
            <button onClick={toggleAudio} style={{ width:42, height:42, borderRadius:'50%', cursor:'pointer',
              background: audioOn ? 'rgba(255,255,255,0.08)' : 'rgba(239,68,68,0.2)',
              border: audioOn ? '.5px solid rgba(255,255,255,0.12)' : '.5px solid rgba(239,68,68,0.45)',
              display:'flex', alignItems:'center', justifyContent:'center' }}>
              {audioOn
                ? <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="1.7" strokeLinecap="round"><path d="M10 2a3 3 0 013 3v5a3 3 0 01-6 0V5a3 3 0 013-3z"/><path d="M4 10a6 6 0 0012 0M10 17v2"/></svg>
                : <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="#f87171" strokeWidth="1.7" strokeLinecap="round"><path d="M10 2a3 3 0 013 3v2M7 7v3a3 3 0 005.9.7M4 4l12 12"/><path d="M4 10a6 6 0 0010.6 3.9M10 17v2"/></svg>
              }
            </button>
            {!isMobileOrTablet && devices.mics.length > 1 && (
              <button onClick={e=>{ e.stopPropagation(); setDevicePanel(p=>p==='mic'?null:'mic') }}
                style={{ position:'absolute', top:-4, right:-4, width:16, height:16, borderRadius:'50%',
                  background: devicePanel==='mic'?'#6366f1':'rgba(99,102,241,0.6)', border:'none', cursor:'pointer',
                  display:'flex', alignItems:'center', justifyContent:'center' }}>
                <svg width="8" height="8" viewBox="0 0 10 10" fill="white"><path d="M2 3l3 4 3-4"/></svg>
              </button>
            )}
          </div>
          <span style={{ fontSize:8, color: audioOn ? 'rgba(255,255,255,0.4)' : '#f87171' }}>마이크</span>
        </div>

        {/* 카메라 */}
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:3 }}>
          <div style={{ position:'relative' }}>
            <button onClick={toggleVideo} style={{ width:42, height:42, borderRadius:'50%', cursor:'pointer',
              background: videoOn ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.05)',
              border: videoOn ? '.5px solid rgba(255,255,255,0.12)' : '.5px solid rgba(255,255,255,0.08)',
              display:'flex', alignItems:'center', justifyContent:'center' }}>
              {videoOn
                ? <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="1.7" strokeLinecap="round"><rect x="1" y="5" width="12" height="10" rx="1.5"/><path d="M13 8l5-3v10l-5-3"/></svg>
                : <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.7" strokeLinecap="round"><path d="M2 2l16 16M8 6H3a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-2"/><path d="M13 8l4-2v8"/></svg>
              }
            </button>
            {!isMobileOrTablet && devices.cameras.length > 1 && (
              <button onClick={e=>{ e.stopPropagation(); setDevicePanel(p=>p==='camera'?null:'camera') }}
                style={{ position:'absolute', top:-4, right:-4, width:16, height:16, borderRadius:'50%',
                  background: devicePanel==='camera'?'#6366f1':'rgba(99,102,241,0.6)', border:'none', cursor:'pointer',
                  display:'flex', alignItems:'center', justifyContent:'center' }}>
                <svg width="8" height="8" viewBox="0 0 10 10" fill="white"><path d="M2 3l3 4 3-4"/></svg>
              </button>
            )}
          </div>
          <span style={{ fontSize:8, color:'rgba(255,255,255,0.4)' }}>카메라</span>
        </div>

        {/* 종료 */}
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:3 }}>
          <button onClick={hangup} style={{ width:46, height:46, borderRadius:'50%', background:'#e53935', border:'none', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="white" stroke="none">
              <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08c-.18-.17-.29-.42-.29-.7 0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28-.79-.73-1.68-1.36-2.66-1.85-.33-.16-.56-.51-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/>
            </svg>
          </button>
          <span style={{ fontSize:8, color:'rgba(255,255,255,0.5)' }}>종료</span>
        </div>

        {/* 스피커 */}
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:3 }}>
          <div style={{ position:'relative' }}>
            <button onClick={() => !isMobileOrTablet && setDevicePanel(p=>p==='speaker'?null:'speaker')}
              style={{ width:42, height:42, borderRadius:'50%',
                background: devicePanel==='speaker' ? 'rgba(99,102,241,0.2)' : 'rgba(255,255,255,0.08)',
                border: devicePanel==='speaker' ? '.5px solid rgba(99,102,241,0.5)' : '.5px solid rgba(255,255,255,0.12)',
                cursor: isMobileOrTablet ? 'default' : 'pointer',
                display:'flex', alignItems:'center', justifyContent:'center' }}>
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="1.7" strokeLinecap="round">
                <polygon points="3,6 7,6 13,1 13,19 7,14 3,14" fill="rgba(255,255,255,.12)"/>
                <path d="M16 6a5 5 0 010 8"/>
              </svg>
            </button>
            {!isMobileOrTablet && devices.speakers.length > 1 && (
              <button onClick={e=>{ e.stopPropagation(); setDevicePanel(p=>p==='speaker'?null:'speaker') }}
                style={{ position:'absolute', top:-4, right:-4, width:16, height:16, borderRadius:'50%',
                  background: devicePanel==='speaker'?'#6366f1':'rgba(99,102,241,0.6)', border:'none', cursor:'pointer',
                  display:'flex', alignItems:'center', justifyContent:'center' }}>
                <svg width="8" height="8" viewBox="0 0 10 10" fill="white"><path d="M2 3l3 4 3-4"/></svg>
              </button>
            )}
          </div>
          <span style={{ fontSize:8, color:'rgba(255,255,255,0.4)' }}>
            {isMobileOrTablet ? '볼륨' : '스피커'}
          </span>
        </div>

        {/* 음성 전환 */}
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:3 }}>
          <button onClick={async () => {
            preventLeaveRef.current = true
            signal({ event:'switch_to_voice', fromName: myName })
            await leaveLivekitRoom(lkRoomRef.current)
            lkRoomRef.current = null
            onSwitchVoice()
          }} style={{ width:42, height:42, borderRadius:'50%', cursor:'pointer',
            background:'rgba(255,255,255,0.08)', border:'.5px solid rgba(255,255,255,0.12)',
            display:'flex', alignItems:'center', justifyContent:'center' }}>
            <svg width="16" height="16" viewBox="0 0 20 20" fill="rgba(255,255,255,0.8)" stroke="none">
              <path d="M3 4a2 2 0 012-2h1.5l2 4.5-2 1.5a9 9 0 004.5 4.5L12.5 11l4.5 2V15a2 2 0 01-2 2C7 17 3 11.5 3 4z"/>
            </svg>
          </button>
          <span style={{ fontSize:8, color:'rgba(255,255,255,0.4)' }}>음성전환</span>
        </div>
      </div>
    </div>
  )
}
