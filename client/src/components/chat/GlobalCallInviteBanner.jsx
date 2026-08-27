// 경로: client/src/components/chat/GlobalCallInviteBanner.jsx
// [FIX 2026-05-08 v6] 옵션 1 — 글로벌 실시간 콜 초대 토스트
//
// 통합 처리:
//   - lecture (강의 초대) — 메시지 + 마이크 정책 UI
//   - voice (음성통화)
//   - video (영상통화)
//
// 동작:
//   1. useStore.pendingInvite 구독 (모든 콜 타입)
//   2. ChatFloatingWindow 가 mount 안 된 상태에서도 토스트 표시
//   3. 거절/수락/30초 타임아웃 시 pendingInvite + _callPending 동기 클리어
//      → InvitesPage 카드도 자동 사라짐
//   4. 수락 시:
//      - 강의: window._lectureInitialMic 세팅 + 채팅창 자동 오픈 → _openLectureMode 이벤트
//      - 음성/영상: 채팅창 자동 오픈 → _autoAccept 플래그로 통화창 즉시 진입

import { useState, useEffect, useRef } from 'react'
import useStore from '../../store/useStore'
import InviteBanner from './InviteBanner'
import { useRingtone } from '../../hooks/useRingtone'
// [FIX 2026-05-08 v6] 강의 초대 수락 시 그룹방 자동 가입 — REST 호출
import http from '../../api'

export default function GlobalCallInviteBanner() {
  const pendingInvite = useStore(s => s.pendingInvite)
  const ws            = useStore(s => s.ws)
  const myId          = useStore(s => s.user?.id)
  const openWindows   = useStore(s => s.openWindows) || []
  const [micChoice, setMicChoice] = useState(false)
  const timerRef = useRef(null)
  const ringtone = useRingtone()

  // 응답 시 자동 타임아웃 클리어 + pendingInvite 변경 시 재설정
  useEffect(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    if (!pendingInvite) {
      ringtone.stop()
      return
    }

    // [FIX 2026-05-19] CFW(채팅창)가 같은 방을 열고 있어도 글로벌 배너로 처리
    //   기존: CFW 가 자체 InviteBanner 띄움 → 이 effect 가 ringtone/timer 정지
    //   변경: CFW 의 자체 InviteBanner 미사용 → 이 effect 가 항상 처리
    // const isCfwOpenForThisRoom = openWindows.some(w => w.id === pendingInvite.roomId)
    // if (isCfwOpenForThisRoom) { ringtone.stop(); return }
    // 본인 발신은 처리 안함
    if (pendingInvite.senderId === myId) { ringtone.stop(); return }

    setMicChoice(false)

    // [FIX 2026-06-12] 그룹 통화 초대는 무링(무음 배너/알림) — 1:1·강의만 ringtone
    const _invRoom = (useStore.getState().rooms || []).find(r => r.id === pendingInvite.roomId)
    if (_invRoom?.type !== 'group') ringtone.startIncoming()

    // 30초 타임아웃 — no_answer 발송
    timerRef.current = setTimeout(() => {
      // [CHANGE 2026-06-29] 강의 초대는 '닫기/타임아웃 시 신호 없음' 정책 — no_answer 미발송.
      //   (강의는 거절 개념 없이 나중에 채팅방 링크로 입장 가능. 통화만 no_answer 발송.)
      if (pendingInvite.callType !== 'lecture'
          && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'video_signal',
          roomId: pendingInvite.roomId,
          event: 'no_answer',
          to: pendingInvite.senderId,
          callType: pendingInvite.callType,
        }))
      }
      // [FIX 2026-05-08 v6] 종료된 알림 보존 (수신자측 — 응답 시간 초과)
      try {
        useStore.getState().addEndedInvite?.({
          kind: pendingInvite.callType === 'lecture' ? 'lecture'
              : pendingInvite.callType === 'video'   ? 'video'
              : 'voice',
          callType: pendingInvite.callType,
          senderId: pendingInvite.senderId,
          senderName: pendingInvite.senderName,
          message: pendingInvite.inviteMessage,
          micPolicy: pendingInvite.micPolicy,
          roomId: pendingInvite.roomId,
          endReason: 'no_answer',
        })
      } catch {}
      useStore.setState(s => ({
        pendingInvite: null,
        rooms: (s.rooms||[]).map(r => r.id === pendingInvite.roomId ? { ...r, _callPending: null } : r),
      }))
      ringtone.stop()
    }, 30000)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [pendingInvite, ws, myId, openWindows, ringtone])

  // 렌더 조건
  if (!pendingInvite) return null
  // [FIX 2026-05-19] CFW(채팅창)가 같은 방을 열고 있어도 배너 유지
  //   기존: CFW가 자체 InviteBanner 표시 → 좌측 하단 배너 숨김
  //   변경: 좌측 하단만 사용 (CFW 내부 InviteBanner는 표시 안 함)
  // const isCfwOpenForThisRoom = openWindows.some(w => w.id === pendingInvite.roomId)
  // if (isCfwOpenForThisRoom) return null
  // 본인이 발신자인 경우는 스킵 (이중 안전장치)
  if (pendingInvite.senderId === myId) return null

  const clear = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    ringtone.stop()  // [FIX 2026-05-08 v6] 응답 시 알림음 정지
    useStore.setState(s => ({
      pendingInvite: null,
      rooms: (s.rooms||[]).map(r => r.id === pendingInvite.roomId ? { ...r, _callPending: null } : r),
    }))
  }

  const onDismiss = () => clear()

  const onReject = () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'video_signal',
        roomId: pendingInvite.roomId,
        event: 'call_reject',
        from: myId,                     // [FIX 2026-05-08 v6] 발신자 ID — 본인 발신 무시 로직용
        fromName: useStore.getState().user?.username || '상대방',
        to: pendingInvite.senderId,
        callType: pendingInvite.callType,
        ...(pendingInvite.callType === 'lecture' ? { targetUserId: myId } : {}),
      }))
    }
    clear()
  }

  const onAccept = async () => {
    const callType = pendingInvite.callType
    const roomId = pendingInvite.roomId

    // [FIX 2026-05-08 v6] 강의 초대 = 그룹방 초대 + 강의 진입 (통합 흐름)
    let acceptedRoom = null  // PUT /rooms/{id}/accept 응답 room 객체 — 직접 사용
    if (callType === 'lecture') {
      const mp = pendingInvite.micPolicy || 'user_choice'
      const micOnAccept = mp === 'force_on'
        || (mp === 'user_choice' && micChoice === true)
      window._lectureInitialMic = micOnAccept

      // 1단계: 그룹방 자동 가입 (멤버 아니면 추가, 이미 멤버면 무시)
      //   서버 응답으로 room 정보 받아 직접 사용 (rooms 갱신 대기 없이)
      try {
        const res = await http.put(`/rooms/${roomId}/accept`)
        acceptedRoom = res?.data || null
        console.log('[강의 수락] 그룹방 가입 OK', { roomId, acceptedRoom })
        // [FIX 2026-05-08 v6] rooms 즉시 갱신 — WS room_update 늦거나 누락 대비
        if (acceptedRoom?.id) {
          useStore.setState(s => {
            const existing = (s.rooms || []).find(r => r.id === acceptedRoom.id)
            return {
              rooms: existing
                ? (s.rooms || []).map(r => r.id === acceptedRoom.id ? { ...r, ...acceptedRoom } : r)
                : [...(s.rooms || []), acceptedRoom]
            }
          })
        }
      } catch (e) {
        console.log('[강의 수락] 그룹방 가입 skip:', e?.response?.status || e?.message)
      }

      // 2단계: WS call_accept 발송
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type:'video_signal',
          roomId, event:'call_accept',
          from: myId,
          to: pendingInvite.senderId,
          targetUserId: myId,
          callType:'lecture',
        }))
      }
    }

    // [FIX 2026-05-26] 음성/영상 통화 수락 시 call_accept WS 전송
    if (callType !== 'lecture') {
      const myId2 = useStore.getState().user?.id
      const ws2 = useStore.getState().ws
      if (ws2 && ws2.readyState === WebSocket.OPEN) {
        ws2.send(JSON.stringify({
          type: 'video_signal',
          roomId,
          event: 'call_accept',
          from: myId2,
          to: pendingInvite.senderId,
          callType: callType || 'voice',
        }))
        console.log('[GlobalCallInviteBanner] call_accept 전송:', { roomId, callType, to: pendingInvite.senderId })
      }
    }

    // [FIX 2026-05-08 v6] 채팅방 + 강의창 자동 진입
    useStore.setState(s => {
      const exists = (s.openWindows || []).some(w => w.id === roomId)
      const room = (s.rooms || []).find(r => r.id === roomId) || acceptedRoom

      const next = {
        pendingInvite: {
          ...pendingInvite,
          _autoAccept: true,
        },
      }
      if (!exists && room) {
        next.openWindows = [...(s.openWindows || []), { id: roomId, room }]
        next.focusedWindow = roomId
      } else if (!room) {
        console.warn('[강의 수락] room 미존재 — 채팅창 mount 실패')
      }
      return next
    })

    // [FIX] 음성/영상 통화 UI 즉시 오픈
    if (callType !== 'lecture') {
      // [FIX 2026-06-12] 그룹 음성 수락 → 그룹 통화창(VideoCallModal audio). 1:1 음성은 VoiceCallOverlay.
      const _accRoom = (useStore.getState().rooms || []).find(r => r.id === roomId) || acceptedRoom
      const _isGroupVoice = callType === 'voice' && _accRoom?.type === 'group'
      if (_isGroupVoice) {
        useStore.setState({ activeCallRoomId: roomId, pendingInvite: null })
        window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType: 'voice' } }))
      } else {
        useStore.setState({
          voiceCallOpen:    callType !== 'video',
          voiceExpanded:    callType !== 'video',
          videoCallOpen:    callType === 'video',
          videoCallInline:  callType === 'video',
          activeCallRoomId: roomId,
          pendingInvite:    null,
        })
        if (callType === 'video') {
          window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId, callType } }))
        }
      }
    }

    // ringtone 정지 + timer 정리
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    ringtone.stop()
  }

  // InviteBanner 에 전달할 invite 객체
  const invite = {
    senderName:    pendingInvite.senderName,
    senderId:      pendingInvite.senderId,
    roomId:        pendingInvite.roomId,
    callType:      pendingInvite.callType,
    micPolicy:     pendingInvite.micPolicy,
    inviteMessage: pendingInvite.inviteMessage,
    // [CHANGE 2026-06-16] 그룹통화 초대 — 그룹방명/그룹초대 표시
    isGroup:       pendingInvite.isGroup,
    roomName:      pendingInvite.roomName,
    _micOnAccept:  micChoice,
  }

  return (
    // [CHANGE 2026-06-30] 우상단 토스트 → 사이드바 하단(좌하단)으로 이동 (통화·강의 초대 공통)
    <div style={{
      position: 'fixed',
      left: 12, bottom: 12,
      width: 376, maxWidth: 'calc(100vw - 16px)',  // InviteBanner 가 width-16 → 360px 결과
      height: 'auto',
      zIndex: 9999,
      pointerEvents: 'none',  // wrapping 자체 클릭 막고 InviteBanner 만 상호작용
    }}>
      <div style={{ pointerEvents: 'auto', position:'relative', minHeight: 220 }}>
        <InviteBanner
          invite={invite}
          onDismiss={onDismiss}
          onReject={onReject}
          onAccept={onAccept}
          onMicChoiceChange={(v) => setMicChoice(v)}
        />
      </div>
    </div>
  )
}
