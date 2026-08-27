// 경로: client/src/components/chat/GlobalLectureInviteBanner.jsx
// [FIX 2026-05-08 v5] 강의 초대 (Phase 2) — 채팅창 없어도 전역에서 InviteBanner 표시
//
// 동작:
//   1. useStore.pendingInvite 구독
//   2. callType==='lecture' 이고 micPolicy 가 있으면 (Phase 2 초대) 렌더
//   3. 거절/수락/dismiss 시 useStore.pendingInvite = null + WS 응답 발송
//   4. 수락 시:
//      - 글로벌 _lectureInitialMic 세팅
//      - 채팅창 자동 오픈 → ChatFloatingWindow 가 _openLectureMode 받아 강의실 진입
//
// ChatFloatingWindow 가 mount 안 된 상태 (사용자가 채팅 목록만 보고 있는 등) 에서
// 강의 초대를 받으면 이 컴포넌트가 대신 처리.

import { useState, useEffect, useRef } from 'react'
import useStore from '../../store/useStore'
import InviteBanner from './InviteBanner'

export default function GlobalLectureInviteBanner() {
  const pendingInvite = useStore(s => s.pendingInvite)
  const ws            = useStore(s => s.ws)
  const myId          = useStore(s => s.user?.id)
  const [micChoice, setMicChoice] = useState(false)
  const timerRef = useRef(null)

  // pendingInvite 변경 시 자동 타임아웃 재설정
  useEffect(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    if (!pendingInvite) return
    if (pendingInvite.callType !== 'lecture') return
    if (!pendingInvite.micPolicy) return  // Phase 1 강의 (micPolicy 없음) 는 메시지 카드로 처리
    setMicChoice(false)
    // 30초 타임아웃 — no_answer 발송
    timerRef.current = setTimeout(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type:'video_signal',
          roomId: pendingInvite.roomId,
          event:'no_answer',
          to: pendingInvite.senderId,
          callType:'lecture',
        }))
      }
      useStore.setState(s => ({
        pendingInvite: null,
        rooms: (s.rooms||[]).map(r => r.id === pendingInvite.roomId ? { ...r, _callPending: null } : r),
      }))
    }, 30000)
    return () => { if (timerRef.current) clearTimeout(timerRef.current) }
  }, [pendingInvite, ws])

  // 렌더 조건 — 강의 + micPolicy 있을 때만
  if (!pendingInvite) return null
  if (pendingInvite.callType !== 'lecture') return null
  if (!pendingInvite.micPolicy) return null

  const clear = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    useStore.setState(s => ({
      pendingInvite: null,
      rooms: (s.rooms||[]).map(r => r.id === pendingInvite.roomId ? { ...r, _callPending: null } : r),
    }))
  }

  const onDismiss = () => clear()

  const onReject = () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type:'video_signal',
        roomId: pendingInvite.roomId,
        event:'call_reject',
        to: pendingInvite.senderId,
        targetUserId: myId,  // 발신측에서 어느 수신자가 거절했는지 식별
        callType:'lecture',
      }))
    }
    clear()
  }

  const onAccept = () => {
    // 마이크 정책 적용
    const mp = pendingInvite.micPolicy
    const micOnAccept = mp === 'force_on'
      || (mp === 'user_choice' && micChoice === true)
    window._lectureInitialMic = micOnAccept

    // 발신측에 수락 통지
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type:'video_signal',
        roomId: pendingInvite.roomId,
        event:'call_accept',
        to: pendingInvite.senderId,
        targetUserId: myId,
        callType:'lecture',
      }))
    }

    // 채팅방 자동 오픈 → ChatFloatingWindow mount 후 _openLectureMode 발화
    const roomId = pendingInvite.roomId
    useStore.setState(s => {
      const exists = (s.openWindows || []).some(w => w.id === roomId)
      if (exists) return {}
      const room = (s.rooms || []).find(r => r.id === roomId)
      if (!room) return {}
      return {
        openWindows: [...(s.openWindows || []), { id: roomId, room, _autoLecture: true }],
        focusedWindow: roomId,
      }
    })

    // 약간 대기 후 _openLectureMode 이벤트 발화 (CFW mount 대기)
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('_openLectureMode', { detail: { roomId, micOnAccept } }))
    }, 400)

    clear()
  }

  // InviteBanner 에 전달할 invite 객체
  const invite = {
    senderName:    pendingInvite.senderName,
    senderId:      pendingInvite.senderId,
    roomId:        pendingInvite.roomId,
    callType:      'lecture',
    micPolicy:     pendingInvite.micPolicy,
    inviteMessage: pendingInvite.inviteMessage,
    _micOnAccept:  micChoice,
  }

  return (
    <InviteBanner
      invite={invite}
      onDismiss={onDismiss}
      onReject={onReject}
      onAccept={onAccept}
      onMicChoiceChange={(v) => setMicChoice(v)}
    />
  )
}
