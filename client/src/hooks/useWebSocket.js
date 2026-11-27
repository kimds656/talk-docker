// 경로: client/src/hooks/useWebSocket.js
// [REFACTOR] Leader Election + talk_ws BroadcastChannel 완전 제거
//
// 변경 전 (버그 근본 원인):
//   리더 탭 1개만 WS 연결 → talk_ws BC relay → handleServerMessage 이중 경로
//   C1: LEADER_KEY userId 없음 / C2: SEND_MESSAGE dead code / C3: 이중 unread
//
// 변경 후 (문제 원인 완전 제거):
//   각 탭이 독립 WS 연결 — 서버 onlineByUser Map이 Set<ws> 다중 연결 지원
//   Leader Election 전체 삭제 / talk_ws BC 전체 삭제
//   handleServerMessage: WS onmessage 단일 경로만 존재
//   talk_sync BC: AUTH / LOGOUT / CLEAR_UNREAD 상태 동기화만 유지
//
// [유지] notify() 포그라운드/백그라운드 알림
// [유지] handleServerMessage 전체 로직
// [유지] BUG-1 FIX: typing 이벤트 data.roomId 전달

import { useEffect, useRef } from 'react'
import useStore from '../store/useStore'
import { wsLog, roomLog, notifLog, authLog } from '../utils/debug'

// [NEW 2026-06-25] 기기 식별자 — 계정당 1세션(뺏기) 정책에서 '같은 기기' 판별/통지 제외용. localStorage 영속.
function getDeviceId() {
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
import http, { roomAPI, isCapacitorApp } from '../api'
import { subscribePush, getPushSupport } from '../api/pushUtils'


// ── 알림 설정 읽기 (localStorage 직접 참조, hook 의존성 없이) ──
function getSettings() {
  try { return JSON.parse(localStorage.getItem('at_settings') || '{}') }
  catch { return {} }
}

// ── [FIX 1] 알림 헬퍼 ────────────────────────────────────────
// 포그라운드(탭 활성 + 포커스): in-app Toast
// 백그라운드(탭 숨김 or 비포커스): OS 토스트 알림
// [FIX 2026-04-24] Vite base='/talk/' 반영 — 웹: /talk/logo-192.png, 앱: /logo-192.png
const LOGO_ICON = `${import.meta.env.BASE_URL}logo-192.png`

// ── 통화 대기 재알림 (macOS 등 requireInteraction 미지원 대응) ──────
// 8초마다 같은 tag로 재발송 → 기존 알림 교체 + 진동/소리 재발생
const _renotifyTimers = {}  // roomId → intervalId
// [FIX 2026-05-10] 제한시간 카운트다운 표시
const _renotifyStart  = {}  // roomId → startedAt(ms)
const CALL_NOTIF_SEC  = 10  // OS 알림 제한시간 10초

async function _sendCallNotification({ title, body, tag, url, silent = false }) {
  // ── Electron: 네이티브 알림 위임 ──
  if (window.talkDesktop?.showNotification) {
    window.talkDesktop.showNotification(title, body, { tag, kind: 'call', url, silent })
    return
  }
  if (Notification.permission !== 'granted') return
  // [FIX7] HTTPS/localhost 환경 체크
  const isSecure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1'
  if (!isSecure) return
  try {
    // [FIX7] SW controller 체크 — 미등록이면 Notification fallback 사용
    const hasController = !!navigator.serviceWorker?.controller
    const sw = hasController ? await Promise.race([
      navigator.serviceWorker?.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('sw timeout')), 3000)),
    ]) : null
    if (sw) {
      await sw.showNotification(title, {
        body,
        icon:    LOGO_ICON,
        badge:   LOGO_ICON,
        tag,
        data:    { url: url || location.origin + '/talk/chat' },
        // [FIX 2026-06-15] 카운트다운 갱신(silent=true)은 소리·진동·재알림 없이 같은 tag 교체만.
        //   기존: 매초 renotify:true/silent:false → OS 알림이 1초마다 반복 발생.
        vibrate: silent ? [] : [200, 100, 200],
        requireInteraction: false,
        renotify: !silent,
        silent: !!silent,
      })
      return
    }
  } catch {}
  // SW 실패 시 Notification API fallback
  try {
    const n = new Notification(title, {
      body,
      icon: LOGO_ICON,
      tag,
      requireInteraction: false,
      renotify: !silent,
      silent: !!silent,
    })
    // [FIX 2026-05-10] location.href 제거 → React 상태 초기화 방지
    //   callRoom 파라미터가 있으면 at:room:openById 이벤트로 채팅창 직접 오픈
    n.onclick = () => {
      window.focus()
      try {
        const callRoom = new URL(url || '', location.origin).searchParams.get('callRoom')
        if (callRoom) {
          window.dispatchEvent(new CustomEvent('at:room:openById', { detail: { roomId: callRoom } }))
        }
      } catch {}
    }
  } catch {}
}

function startCallRenotify({ roomId, title, body, url }) {
  // ── Electron: 메인 프로세스 재알림 위임 ──
  if (window.talkDesktop?.startCallRenotify) {
    window.talkDesktop.startCallRenotify({ roomId, title, body, url })
    return
  }
  // 포그라운드면 실행 안 함
  if (!document.hidden && document.hasFocus?.()) return
  stopCallRenotify(roomId)
  _renotifyStart[roomId] = Date.now()

  // [FIX 2026-05-10] 1초마다 갱신 — 남은 시간 카운트다운 표시
  //   body 두 번째 줄에 "⏱ 29초 후 자동 종료" 형태로 표시
  const buildBody = () => {
    const elapsed = Math.floor((Date.now() - _renotifyStart[roomId]) / 1000)
    const rem = Math.max(1, CALL_NOTIF_SEC - elapsed)
    return `${body}\n⏱ ${rem}초 후 자동 종료`
  }

  // 즉시 1회 발송 (카운트다운 포함) — 최초 1회만 소리/진동
  _sendCallNotification({ title, body: buildBody(), tag: `call-${roomId}`, url, silent: false })

  // 1초마다 카운트다운 업데이트 — silent 갱신(같은 tag 교체, 재알림 없음)
  _renotifyTimers[roomId] = setInterval(() => {
    // 포그라운드 복귀 시 즉시 중단 + 알림 닫기
    if (!document.hidden && document.hasFocus?.()) {
      stopCallRenotify(roomId)
      // SW 알림도 닫기
      navigator.serviceWorker?.ready.then(sw => {
        sw.getNotifications?.({ tag: `call-${roomId}` }).then(ns => ns.forEach(n => n.close()))
      }).catch(() => {})
      return
    }
    const elapsed = Math.floor((Date.now() - _renotifyStart[roomId]) / 1000)
    // 30초 경과 시 자동 중단 (no_answer 타이머와 동기)
    if (elapsed >= CALL_NOTIF_SEC) {
      stopCallRenotify(roomId)
      return
    }
    _sendCallNotification({ title, body: buildBody(), tag: `call-${roomId}`, url, silent: true })
  }, 1000)
}

function stopCallRenotify(roomId) {
  // ── Electron: 메인 프로세스 알림 중단 위임 ──
  if (window.talkDesktop?.stopCallRenotify) {
    window.talkDesktop.stopCallRenotify(roomId ?? null)
    return
  }
  if (!roomId) {
    // roomId 없으면 전체 중지
    Object.keys(_renotifyTimers).forEach(id => {
      clearInterval(_renotifyTimers[id])
    })
    Object.keys(_renotifyTimers).forEach(id => delete _renotifyTimers[id])
    Object.keys(_renotifyStart).forEach(id => delete _renotifyStart[id])
    return
  }
  if (_renotifyTimers[roomId]) {
    clearInterval(_renotifyTimers[roomId])
    delete _renotifyTimers[roomId]
  }
  delete _renotifyStart[roomId]
}
// CFW/InviteBanner 등 외부에서도 호출 가능하도록 전역 노출
window._stopCallRenotify = stopCallRenotify

// ── WS 레벨 no_answer 타이머 — CFW 없을 때 30초 후 자동 부재중 처리 ──────
// CFW가 마운트되면 자체 incomingTimerRef가 이 타이머보다 먼저 처리
// CFW 없는 경우(창 닫힌 상태)에만 실질적으로 동작
const _wsCallTimers = {}  // roomId → timeoutId
window._wsCallTimers = _wsCallTimers  // CFW에서 clearTimeout 접근용

function _startWsCallTimer(roomId, callType, senderId) {
  if (_wsCallTimers[roomId]) clearTimeout(_wsCallTimers[roomId])
  // [FIX] 타이머 등록 시각 기록 → 콜백 실행 시 새 call_invite가 있으면 무효화
  const timerTs = Date.now()
  _wsCallTimers[roomId] = setTimeout(() => {
    delete _wsCallTimers[roomId]

    // [FIX] 타이머 등록 후 새 call_invite가 왔으면 (pendingInvite._ts > timerTs) → skip
    const state = useStore.getState()
    const freshInvite = state.pendingInvite?.roomId === roomId && (state.pendingInvite._ts || 0) > timerTs
    const freshPending = (state.rooms||[]).find(r => r.id === roomId)?._callPending?._ts > timerTs
    if (freshInvite || freshPending) {
      console.log('[📞 WS타이머 skip - 새 call_invite 있음]', { roomId, timerTs, inviteTs: state.pendingInvite?._ts })
      return
    }

    stopCallRenotify(roomId)
    console.log('[📞 WS타이머 만료 - callCleanup 실행 → _callPending null]', { roomId, timerTs })
    console.log('%c[🔴_callPending CLEAR (callCleanup 타이머)]', 'color:#ef4444;font-weight:bold', {
      roomId, timerTs,
      pendingChannelId: (useStore.getState().rooms||[]).find(r=>r.id===roomId)?._callPending?.channelId || null,
    })
    // store 정리
    useStore.setState(s => ({
      rooms: (s.rooms || []).map(r => r.id === roomId ? { ...r, _callPending: null } : r),
      videoParticipants: { ...(s.videoParticipants||{}), [roomId]: 0 },
      videoCallTypes:    { ...(s.videoCallTypes||{}),    [roomId]: {} },
      pendingInvite: s.pendingInvite?.roomId === roomId ? null : s.pendingInvite,
    }))
    window.dispatchEvent(new CustomEvent('at:callCleanup', { detail: { roomId } }))
    // CFW가 이미 no_answer를 보냈을 수 있으므로 중복 방지: openWindows에 이 방이 있으면 skip
    const hasWindow = (useStore.getState().openWindows || []).some(w => w.id === roomId)
    if (!hasWindow) {
      const ws = useStore.getState().ws
      if (ws?.readyState === WebSocket.OPEN) {
        console.log('[📞 WS타이머 no_answer 전송]', { roomId, callerId: senderId, callType })
        ws.send(JSON.stringify({ type: 'video_signal', roomId, event: 'no_answer', to: senderId || null, callerId: senderId || null, callType: callType || 'voice' }))
      }
    }
  }, 30000)
}

async function notify({ title, body, tag = 'talk', url, roomId, kind, clickTarget, skipInApp = false }) {
  // ── [알림 설정] 대화방별 토글(RoomDrawer 알림 탭) 반영 ──────────────
  //   at_noti_{roomId}          : 'off' → 이 방 알림 전체 끄기 (통화 제외)
  //   at_noti_{roomId}_sound    : 'off' → 무음
  //   at_noti_{roomId}_preview  : 'off' → 본문 숨김(미리보기 끄기)
  let soundOff = false, previewOff = false
  if (roomId && kind !== 'call') {
    try {
      if (localStorage.getItem(`at_noti_${roomId}`) === 'off') return
      soundOff   = localStorage.getItem(`at_noti_${roomId}_sound`)   === 'off'
      previewOff = localStorage.getItem(`at_noti_${roomId}_preview`) === 'off'
    } catch {}
  }
  const displayBody = previewOff ? '새 메시지가 도착했습니다' : body

  // Electron: 포커스/포그라운드 여부와 무관하게 항상 네이티브 알림
  if (window.talkDesktop?.showNotification) {
    window.talkDesktop.showNotification(title, displayBody, {
      tag, kind, roomId, silent: soundOff,
      url: url || location.origin + '/talk/chat',
    })
    return
  }

  // 해당 방이 포커스된 창이면 알림 생략 (브라우저만 해당)
  const focusedId = useStore.getState().focusedWindowId
  if (roomId && focusedId === roomId && !document.hidden) return

  const isBackground = document.hidden
    || document.visibilityState === 'hidden'
    || !document.hasFocus?.()

  // ── 토스트 표시 조건 (toastMode 설정 반영) ─────────────
  // always    : 항상
  // no-window : 채팅창 열려있지 않을 때 (default)
  // background: 백그라운드일 때만
  if (!skipInApp) {
    const toastMode = getSettings().toastMode || 'no-window'
    const openWindows = useStore.getState().openWindows || []
    const hasOpenWindow = roomId ? openWindows.some(w => w.id === roomId) : false

    // call 알림은 포그라운드에서 토스트 제거 — InviteBanner(사이드바 카드)로 표시
    const isCallForeground = kind === 'call' && !isBackground

    const showToast =
      !isCallForeground && (
        toastMode === 'always' ||
        (toastMode === 'no-window' && !hasOpenWindow) ||
        (toastMode === 'background' && isBackground)
      )

    if (showToast) {
      useStore.getState().addInAppToast({ title, body: displayBody, tag, kind, roomId })
    }
  }

  // ── OS 알림 — 백그라운드/포커스 없을 때 (브라우저 전용) ──────────────
  const shouldNotifyOS = document.hidden
    || document.visibilityState === 'hidden'
    || !document.hasFocus?.()

  if (shouldNotifyOS) {
    if (Notification.permission === 'default') {
      try { await Notification.requestPermission() } catch (_) {}
    }
    if (Notification.permission !== 'granted') return

    const notifOpts = {
      body: displayBody,
      icon:    LOGO_ICON,
      badge:   LOGO_ICON,
      tag,
      data:    { url: url || location.origin + '/talk/chat' },
      vibrate: soundOff ? [] : [100, 50, 100],
      silent:  soundOff,
      requireInteraction: false,  // 브라우저 포커스 시 자동 닫히도록
      renotify: kind === 'call',
    }
    let swOk = false
    try {
      // SW ready에 500ms 타임아웃 — 미등록/비활성 시 즉시 Notification API로 fallback
      const sw = await Promise.race([
        navigator.serviceWorker?.ready,
        new Promise((_, rej) => setTimeout(() => rej(new Error('SW timeout')), 500)),
      ])
      if (sw) {
        await sw.showNotification(title, notifOpts)
        swOk = true
      }
    } catch (e) {
      console.warn('[notify] SW 알림 실패, Notification API 시도:', e.message)
    }
    if (!swOk) {
      // SW 실패 시 Notification API fallback
      try {
        const n = new Notification(title, { body: displayBody, icon: LOGO_ICON, tag, silent: soundOff, requireInteraction: kind === 'call' })
        // [FIX 2026-05-10] location.href 제거 → React 상태 보존
        n.onclick = () => {
          window.focus()
          try {
            // [NEW 2026-06-22] 알림 종류별 딥링크
            if (roomId) { window.dispatchEvent(new CustomEvent('at:room:openById', { detail: { roomId } })); n.close(); return }
            if (clickTarget === 'notice') { window.dispatchEvent(new CustomEvent('open-notice-modal')); n.close(); return }
            if (clickTarget === 'notes' || clickTarget === 'contacts') {
              window.dispatchEvent(new CustomEvent('at:contactsTab', { detail: { tab: clickTarget === 'notes' ? 'note' : 'contacts' } })); n.close(); return
            }
            const callRoom = new URL(url || '', location.origin).searchParams.get('callRoom')
            if (callRoom) window.dispatchEvent(new CustomEvent('at:room:openById', { detail: { roomId: callRoom } }))
          } catch {}
        }
      } catch (e) {
        console.warn('[notify] Notification API 실패:', e.message)
      }
    }
  }
}

export default function useWebSocket() {

  // ── Electron: 알림 클릭 → 채팅방 오픈 ──────────────────────
  useEffect(() => {
    if (!window.talkDesktop?.onNotifClicked) return
    window.talkDesktop.onNotifClicked(({ roomId }) => {
      if (roomId) window.dispatchEvent(new CustomEvent('at:room:openById', { detail: { roomId } }))
    })
  }, [])

  // [NEW 2026-06-22] OS 앱 뱃지 + 탭 제목 미읽음 표시 (채팅 + 쪽지 합계)
  useEffect(() => {
    const base = (document.title || 'assetTalk').replace(/^\(\d+\)\s*/, '')
    const update = () => {
      try {
        const st = useStore.getState()
        const roomUnread = Array.from((st.unread || new Map()).values())
          .reduce((a, v) => a + (typeof v === 'number' ? v : (v?.size ?? v?.length ?? 0)), 0)
        const total = roomUnread + (Number(st.noteUnread) || 0)
        // [FIX 2026-06-30] Electron 에선 navigator.setAppBadge 가 '검정 기본 오버레이'를 그려
        //   커스텀 빨간 오버레이를 덮어쓴다. → Electron 은 IPC(set-badge-count)로 빨간 오버레이만
        //   갱신하고 setAppBadge 는 호출하지 않는다. 브라우저는 기존대로 setAppBadge 사용.
        if (window.talkDesktop) {
          window.talkDesktop.setBadgeCount?.(total > 0 ? total : 0)
        } else if (navigator.setAppBadge) {
          if (total > 0) navigator.setAppBadge(total); else navigator.clearAppBadge?.()
        }
        document.title = total > 0 ? `(${total}) ${base}` : base
      } catch {}
    }
    update()
    const unsub = useStore.subscribe(update)
    return () => { try { unsub() } catch {} }
  }, [])

  // 브라우저 포커스 시 call 태그 OS 알림 즉시 닫기
  useEffect(() => {
    const closeCallNotifications = async () => {
      try {
        const sw = await Promise.race([
          navigator.serviceWorker?.ready,
          new Promise((_, rej) => setTimeout(() => rej(), 500)),
        ])
        if (sw?.getNotifications) {
          const notifs = await sw.getNotifications()
          notifs.forEach(n => {
            if (n.tag && n.tag.startsWith('call-')) n.close()
          })
        }
      } catch {}
      // stopCallRenotify 전체 중지
      window._stopCallRenotify?.()
    }
    // [2026-06-12] 백그라운드 presence — 탭 숨김/포커스 변화 시 서버에 set_status 전송.
    //   서버는 background 유저를 onlineByUser 에 유지(통화 가능) + 'background' 뱃지로 표시.
    //   (연결 자체는 서버 protocol ping(keepalive)으로 백그라운드에서도 유지됨)
    const sendPresence = () => {
      const ws = wsRef.current
      if (!ws || ws.readyState !== WebSocket.OPEN) return
      const hidden = document.hidden || document.visibilityState === 'hidden'
      try {
        ws.send(JSON.stringify({ type: 'set_status', status: hidden ? 'background' : 'online' }))
      } catch {}
    }
    const onFocus = () => { closeCallNotifications(); sendPresence() }
    const onVisible = () => { if (!document.hidden) closeCallNotifications(); sendPresence() }
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', sendPresence)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', sendPresence)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const {
    token, setWs, addMessage, addRoom, removeRoom,
    setOnlineUsers, setTyping, setNoteUnread,
    setCurrentRoom, addPendingInvitation, updateRoomMembers, patchUser,
    addNotifHistory,
    setGroupSettingsBadge, setKickedAlert,
    addPendingDirectRequest, removePendingDirectRequest,
    mergeUsers,
  } = useStore()

  const reconnectTimer    = useRef(null)
  const reconnectAttempts = useRef(0)   // [FIX 2026-04-28] 재연결 백오프 카운터
  const wsRef             = useRef(null)
  // [NEW 2026-09-13] 서버가 '이 토큰으로는 안 된다' 고 명시한 경우 재연결을 영구 중단한다.
  //   소켓 자체는 정상적으로 열리고 거부는 그 다음 단계(auth 메시지)에서 일어나므로,
  //   전송 계층만 보는 재연결 로직은 이유를 모른 채 무한히 되돌아온다.
  const authRejected      = useRef(false)


  // ── 인증 완료 후 동기화 ──────────────────────────────────────
  // [MOVE 2026-09-13] ws.onopen → auth_ok.
  //   소켓 open 은 '연결됨' 일 뿐 '인증됨' 이 아니다. 서버가 auth 단계에서 거부하는
  //   경우(비활성 계정 / 비활성 회원사 / 폐기 토큰) onopen 에서 REST 를 때리면
  //   재연결 회차마다 403 이 쏟아진다. 인증이 확인된 뒤에만 실행한다.
  function runPostAuthSync() {
      // pending 그룹 초대 목록 복원 (토스트 없이 뱃지만)
      fetch('/talk/api/invitations/pending', {
        headers: { Authorization: `Bearer ${token}` }
      }).then(r => r.json()).then(list => {
        if (Array.isArray(list))
          useStore.getState().setPendingInvitations?.(list)
      }).catch(() => {})

      // [v3 2026-05-07 5e] user_notifications 동기화 — 알림 배지 + 알림센터 데이터
      fetch('/talk/api/notifications', {
        headers: { Authorization: `Bearer ${token}` }
      }).then(r => r.json()).then(data => {
        // 서버 응답 형식: { items: [...], unreadCount: N } 또는 [...]
        const list = Array.isArray(data) ? data : (data?.items || [])
        useStore.getState().setUserNotifications?.(list)
      }).catch(() => {})

      // WS 연결 성공 시: 미읽음 카운트 동기화
      // [FIX] 재연결마다 hasMissedNotifications 초기화
      useStore.getState().setHasMissedNotifications(false)
      // [FIX] currentRoom도 열린 방으로 처리해 unread 삭제 방지
      useStore.setState(s => {
        const unread = s.unread instanceof Map ? new Map(s.unread) : new Map(Object.entries(s.unread || {}))
        const openIds = new Set([
          ...(s.openWindows||[]).map(w => w.id),
          ...(s.currentRoom?.id ? [s.currentRoom.id] : []),
        ])
        openIds.forEach(rid => unread.delete(rid))
        return { unread }
      })
      // 1단계: 현재 열린 창은 즉시 배지 초기화 (재연결 시 덮어쓰기 방지)
      useStore.setState(s => {
        const unread = s.unread instanceof Map ? new Map(s.unread) : new Map(Object.entries(s.unread || {}))
        const openIds = new Set((s.openWindows||[]).map(w => w.id))
        openIds.forEach(rid => unread.delete(rid))
        return { unread }
      })
      // 2단계: DB에서 닫힌 창(미열림 방)의 카운트만 적용
      fetch('/talk/api/rooms/unread-counts', {
        headers: { Authorization: `Bearer ${token}` }
      }).then(r => r.json()).then(counts => {
          console.log('서버 카운트:', counts)
          console.log('hasMissedNotifications:', useStore.getState().hasMissedNotifications)
          console.groupEnd()

          // [FIX3] missed_notifications가 이미 처리됐으면 unread-counts 적용 건너뜀
          if (useStore.getState().hasMissedNotifications) {
            return
          }
          if (counts && typeof counts === 'object') {
            useStore.setState(s => {
              const unread = s.unread instanceof Map ? new Map(s.unread) : new Map(Object.entries(s.unread || {}))
              const openIds = new Set((s.openWindows||[]).map(w => w.id))
              Object.entries(counts).forEach(([rid, cnt]) => {
                if (openIds.has(rid)) return
                unread.set(rid, cnt)
              })
              return { unread }
            })
          }
        }).catch(e => console.error('[UNREAD] onopen 오류:', e))

      // WS 연결 성공 시: 알림 권한 선요청 + Push 구독 갱신
      try {
        const { canPush } = getPushSupport()
        if (canPush) {
          if (Notification.permission === 'default') {
            Notification.requestPermission().catch(() => {})
          }
          if (Notification.permission === 'granted') {
            subscribePush().catch(() => {})
          }
        }
      } catch (_) {}
  }

  // ── handleServerMessage — store 최신값 직접 참조, 단일 경로 ──
  function handleServerMessage(data) {
    const s    = getSettings()
    const push = s.pushOn !== false  // 기본 true

    // currentRoom을 store에서 직접 읽어 stale closure 방지
    const { currentRoom } = useStore.getState()

    switch (data.type) {

      case 'missed_notifications': {
        notifLog.log('미수신:', data.messages?.length, '대화,', data.notes?.length, '쪽지,', data.pendingDirectRequests?.length, '1:1요청')
        console.log('수신 방 목록:', (data.messages||[]).map(m => ({
          roomId: m.roomId, count: m.count, roomName: m.roomName
        })))
        console.log('현재 unread Map:', Object.fromEntries(useStore.getState().unread || new Map()))
        console.log('현재 openWindows:', (useStore.getState().openWindows||[]).map(w => w.id))
        console.log('현재 recentlyCleared:', Object.fromEntries(useStore.getState().recentlyCleared || new Map()))
        console.groupEnd()
        const msgs    = data.messages || []
        const notes   = data.notes    || []
        const pending = data.pendingDirectRequests || []

        // [FIX3] missed_notifications 수신 플래그 설정 → unread-counts 덮어쓰기 차단
        useStore.getState().setHasMissedNotifications(true)

        // ── 대화 메시지: unread 카운트 + rooms._last 갱신 + 없는 방 서버 조회 ──
        if (msgs.length > 0) {
          useStore.setState(s => {
            const unread = s.unread instanceof Map ? new Map(s.unread) : new Map(Object.entries(s.unread || {}))
            // [Fix] 누적 방지 — missed_notifications에 포함된 roomId는 서버값으로 덮어쓰기
            // [Fix2] 이미 열린 창(사용자가 보고 있는 방)은 unread 갱신 금지 — 창 열기 후 배지 부활 버그 수정
            const openRoomIds = new Set([
              ...(s.openWindows||[]).map(w => w.id),
              // currentRoom도 열린 방으로 처리 (singleMode)
              ...(s.currentRoom?.id ? [s.currentRoom.id] : [])
            ])
            const missedRoomIds = new Set(msgs.map(m => m.roomId))
            // [FIX3] missed_notifications에 없는 방 = 서버 확인 결과 unread 0 → 초기화
            // 기존 unread Map에서 미언급 방 제거 (stale 카운트 제거)
            unread.forEach((_, rid) => {
              if (!missedRoomIds.has(rid) && !openRoomIds.has(rid)) {
                unread.delete(rid)
              }
            })
            // [FIX] 서버 DB값 항상 신뢰 — 열린 창만 제외
            msgs.forEach(r => {
              if (openRoomIds.has(r.roomId)) {
                console.log(`[DBG] missed skip (열린창): roomId=${r.roomId}`)
                return
              }
              console.log(`[DBG] missed unread 적용: roomId=${r.roomId} count=${r.count}`)
              unread.set(r.roomId, Number(r.count))
            })
            // rooms._last 갱신 (있는 방만)
            const rooms = (s.rooms||[]).map(r => {
              const m = msgs.find(x => x.roomId === r.id)
              if (!m) return r
              return {
                ...r,
                _last: m.lastMessage
                  ? m.lastMessage
                  : { content: `${m.count}개의 새 메시지`, type: 'text', createdAt: new Date().toISOString() }
              }
            })
            return { unread, rooms }
          })

          // rooms에 없는 방은 서버에서 조회해 추가 (배지/사이드바 표시 보완)
          const s = useStore.getState()
          const missingRoomIds = msgs
            .filter(m => !(s.rooms||[]).some(r => r.id === m.roomId))
            .map(m => m.roomId)
          if (missingRoomIds.length > 0) {
            Promise.allSettled(
              missingRoomIds.map(id =>
                http.get(`/rooms/${id}`).catch(() => null)
              )
            ).then(results => {
              const newRooms = results
                .filter(r => r.status === 'fulfilled' && r.value?.id)
                .map(r => r.value)
              if (newRooms.length > 0) {
                useStore.setState(s2 => ({
                  rooms: [
                    ...(s2.rooms||[]).filter(r => !newRooms.some(nr => nr.id === r.id)),
                    ...newRooms.map(r => {
                      const m = msgs.find(x => x.roomId === r.id)
                      return m
                        ? { ...r, _last: m.lastMessage || { content: m.lastContent, type:'text', createdAt: new Date().toISOString() } }
                        : r
                    })
                  ]
                }))
              }
            })
          }
        } else {
          // [FIX3] missed_notifications 왔지만 msgs = [] → 모든 방 unread 0 (서버 확인)
          useStore.setState(s => {
            const openRoomIds = new Set((s.openWindows||[]).map(w => w.id))
            const unread = s.unread instanceof Map ? new Map(s.unread) : new Map(Object.entries(s.unread || {}))
            unread.forEach((_, rid) => {
              if (!openRoomIds.has(rid)) unread.delete(rid)
            })
            return { unread }
          })
        }

        // ── 쪽지 배지 갱신 ──
        if (notes.length > 0 || data.noteUnread > 0) {
          setNoteUnread(data.noteUnread || notes.length)
        }

        // ── pending 1:1 채팅 요청 복원 ──
        if (pending.length > 0) {
          const store = useStore.getState()
          pending.forEach(req => {
            // pendingDirectRequests 스토어에 추가
            store.addPendingDirectRequest?.({
              requesterId:     req.requesterId,
              requesterName:   req.requesterName,
              requesterTenant: req.requesterTenant,
              roomId:          req.roomId,
            })
            // [FIX] 로그인 시 복원: 뱃지/rooms만 갱신, 창 자동 오픈 금지
            if (req.roomId) {
              const existRoom = (store.rooms||[]).find(r => r.id === req.roomId)
              const pendingRoom = {
                ...(existRoom || { id: req.roomId, type:'direct', name: req.requesterName }),
                status: 'pending',
                requesterName: req.requesterName,
              }
              useStore.setState(s => {
                const inRooms = (s.rooms||[]).some(r => r.id === req.roomId)
                return {
                  rooms: inRooms
                    ? (s.rooms||[]).map(r => r.id === req.roomId ? { ...r, status:'pending', requesterName: req.requesterName } : r)
                    : [pendingRoom, ...(s.rooms||[])],
                  // openWindows 변경 없음 — 뱃지로만 표시, 창은 사용자가 직접 열어야 함
                }
              })
            }
            // OS 알림
            notify({
              title: `${req.requesterName}님이 1:1 채팅을 요청했습니다`,
              body:  req.requesterTenant || '1:1 대화 요청',
              tag:   `direct-req-${req.requesterId}`,
              skipInApp: true,
            })
          })
          notifLog.log(`pending 1:1 요청 ${pending.length}건 복원 완료`)
        }
        break
      }

      case 'room_restriction': {
        // [NEW 2026-11-24] 협력 관계 해제 → 대화방 사용 제한 / 해제 (restriction: 'room' | 'self' | null)
        //   입력창 비활성 여부는 ChatFloatingWindow 의 liveRoom.restriction 으로 판단한다.
        useStore.setState(s => ({
          rooms: (s.rooms||[]).map(r =>
            r.id === data.roomId ? { ...r, restriction: data.restriction || null } : r
          ),
          openWindows: (s.openWindows||[]).map(w =>
            w.id === data.roomId ? { ...w, room: { ...w.room, restriction: data.restriction || null } } : w
          ),
        }))
        break
      }

      case 'room_status_changed': {
        // [FIX] 거절자 B 화면 room status 동기화
        useStore.setState(s => ({
          rooms: (s.rooms||[]).map(r =>
            r.id === data.roomId ? { ...r, status: data.status } : r
          ),
          openWindows: (s.openWindows||[]).map(w =>
            w.id === data.roomId ? { ...w, room: { ...w.room, status: data.status } } : w
          ),
        }))
        break
      }

      case 'direct_status_changed': {
        // ════════════════════════════════════════
        // 1:1 요청 상태 변경 통합 핸들러
        // status: pending | active | rejected
        // myStatus: pending_sent | pending | active | rejected
        // requesterRole: 'sender'(요청자) | 'receiver'(수신자) — 서버에서 명시적 전달
        // ════════════════════════════════════════
        const { roomId, status: wsStatus, myStatus, actorId, actorName, room: newRoom, isNew, requesterRole } = data
        const myId = useStore.getState().user?.id
        // 내가 요청자(sender)인지 수신자(receiver)인지 서버가 명시적으로 전달
        const amISender = requesterRole === 'sender'

        wsLog.log('direct_status_changed', wsStatus, 'room:', roomId, 'actor:', actorName, 'role:', requesterRole)

        useStore.setState(s => {
          const existing = (s.rooms||[]).find(r => r.id === roomId)
          const updatedRoom = {
            ...(newRoom || existing || { id: roomId }),
            status: myStatus || wsStatus,
            requesterRole,  // 역할 정보 저장 → CFW에서 amIRequester 판단에 사용
          }

          // rooms 갱신
          const rooms = existing
            ? (s.rooms||[]).map(r => r.id === roomId ? updatedRoom : r)
            : [updatedRoom, ...(s.rooms||[])]

          // openWindows 갱신 (status만 변경)
          const openWindows = (s.openWindows||[]).map(w =>
            w.id === roomId
              ? { ...w, room: { ...w.room, status: myStatus || wsStatus } }
              : w
          )

          // pending 수신 시 메시지 초기화
          // isNew(최초 방) + 수신자일 때만 초기화 — 재요청(기존 방)은 이력 보존
          const messages = (wsStatus === 'pending' && !amISender && data.isNew)
            ? (s.messages||[]).filter(m => m.roomId !== roomId)
            : s.messages

          return { rooms, openWindows, messages }
        })

        // [카카오 방식] pending 수신자 처리 — 수락/거절 프로세스 없이 즉시 자동 수락
        if (wsStatus === 'pending' && !amISender) {
          const store = useStore.getState()
          // 즉시 수락 API 호출 — 사내(동일 테넌트)와 동일하게 처리
          http.post('/direct/request', { targetId: actorId, action: 'accept' })
            .catch(() => {
              http.put('/direct-requests/respond', { requesterId: actorId, action: 'accept' }).catch(() => {})
            })

          // [P1 수정] rooms에 active 상태로 즉시 반영 (창 유무 무관)
          const roomData = (store.rooms||[]).find(r => r.id === roomId)
          const activeRoom = {
            ...(newRoom || roomData || { id: roomId }),
            status: undefined,
            requesterName: undefined,
          }
          useStore.setState(s => {
            const exists = (s.rooms||[]).some(r => r.id === roomId)
            return {
              rooms: exists
                ? (s.rooms||[]).map(r => r.id === roomId ? { ...r, status: undefined, requesterName: undefined } : r)
                : [activeRoom, ...(s.rooms||[])],
              openWindows: (s.openWindows||[]).map(w =>
                w.id === roomId
                  ? { ...w, room: { ...w.room, status: undefined, requesterName: undefined } }
                  : w
              ),
            }
          })

          // [P1 수정] pendingDirectRequests에 추가하지 않고, 혹시 있으면 제거
          store.removePendingDirectRequest?.(actorId)

          // OS 알림 표시
          notify({
            title: `${actorName}님이 1:1 채팅을 시작했습니다`,
            body:  data.room?.requesterTenant || '새 대화',
            tag:   `direct-req-${actorId}`,
            skipInApp: true,
          })
        }

        // [카카오 방식] 요청자(sender) 처리
        // B가 즉시 수락하므로 pending_sent 상태는 매우 짧게 유지됨
        // active WS 이벤트가 곧 도착하므로 창만 열어두기
        if (wsStatus === 'pending' && amISender) {
          const wins = useStore.getState().openWindows || []
          const existWin = wins.find(w => w.id === roomId)
          if (!existWin) {
            // [FIX 2026-06-03] store.rooms 에 아직 없을 수 있으므로 newRoom 폴백.
            //   기존엔 room 을 못 찾으면 창을 안 열어 → 신규 상대 첫 클릭 시 대화창 미진입
            //   (두번째 클릭에야 열리던 문제)
            const room = (useStore.getState().rooms||[]).find(r => r.id === roomId)
                       || newRoom
                       || { id: roomId, type: 'direct' }
            useStore.setState(s => ({
              openWindows: [...(s.openWindows||[]),
                { id: roomId, room: { ...room, status: 'pending_sent' } }]
            }))
          }
        }

        // active 수신 — 양측 모두 창 오픈 + status 초기화
        if (wsStatus === 'active') {
          const store = useStore.getState()
          store.removePendingDirectRequest?.(actorId)
          // [FIX 2026-06-11] 대화창 중복(2개) 수정.
          //   기존: existWin 검사를 setState 밖에서 해서, HTTP 응답/WS 가 거의 동시에 도착하면
          //         둘 다 "창 없음"으로 판정해 각각 창을 열어 2개가 떴음(race).
          //   변경: 검사+추가를 한 setState 안에서 원자적으로 — 이미 같은 roomId 창이 있으면
          //         새로 열지 않고 status 만 초기화. 동시 호출에도 창은 1개만 유지.
          const applyOpen = (roomObj) => {
            const cleanRoom = { ...roomObj, status: undefined, requesterName: undefined, created_by: null }
            useStore.setState(s => {
              const hasWin = (s.openWindows||[]).some(w => w.id === roomId)
              return {
                rooms: (s.rooms||[]).some(r => r.id === roomId)
                  ? (s.rooms||[]).map(r => r.id === roomId ? cleanRoom : r)
                  : [cleanRoom, ...(s.rooms||[])],
                openWindows: hasWin
                  ? (s.openWindows||[]).map(w =>
                      w.id === roomId
                        ? { ...w, room: { ...w.room, status: undefined, requesterName: undefined, created_by: null } }
                        : w)
                  : [...(s.openWindows||[]), { id: roomId, room: cleanRoom }],
              }
            })
          }
          const room = newRoom
            || (useStore.getState().rooms||[]).find(r => r.id === roomId)
          if (room) {
            applyOpen(room)
          } else {
            // rooms·payload 어디에도 없으면 서버에서 조회 후 동일 멱등 처리
            http.get(`/rooms/${roomId}`).then(freshRoom => {
              if (!freshRoom?.id) return
              applyOpen(freshRoom)
            }).catch(() => {})
          }
          // [FIX] 채팅 요청 수락 알림 toast 제거 — 자동수락이므로 불필요
        }

        break
      }

      // [NEW 2026-09-13] 인증 성공 — 백오프 카운터는 '여기서' 초기화한다.
      //   onopen 에서 초기화하면 소켓이 열린 것만으로 성공으로 간주되어,
      //   서버가 auth 단계에서 거부·close 할 때 백오프가 영원히 증가하지 않는다.
      //   (증상: 2초 간격 무한 재연결 + 매 회차 REST 호출 폭주)
      case 'auth_ok': {
        reconnectAttempts.current = 0
        // 재연결 시 서버 pending 요청 최신화 (stale 방지) — 토스트 없이 뱃지만 갱신
        //   [MOVE 2026-09-13] onopen → auth_ok. 인증되지 않은 연결에서 REST 를 때리지 않는다.
        fetch('/talk/api/direct-requests/pending', {
          headers: { Authorization: `Bearer ${token}` }
        }).then(r => r.json()).then(list => {
          if (Array.isArray(list))
            useStore.getState().setPendingDirectRequests?.(list)
        }).catch(() => {})
        runPostAuthSync()
        break
      }

      // [NEW 2026-09-13] 서버가 토큰을 강제 폐기한 경우(관리자 revoke-tokens, 분실 대응).
      //   서버는 2026-07-30 부터 이 메시지를 보내고 있었으나 클라이언트에 케이스가 없어
      //   무시되었고, 그 결과 재연결만 무한 반복되었다.
      case 'force_logout': {
        authRejected.current = true
        clearTimeout(reconnectTimer.current)
        try {
          window._atLogoutFlag = true
          localStorage.removeItem('at_token')
          localStorage.removeItem('at_user')
          sessionStorage.removeItem('at_token_s')
          window._atLogoutFlag = false
        } catch (_) {}
        window.location.href = '/talk/login'
        break
      }

      // [NEW 2026-09-13] 서버가 WS 인증을 거부한 경우.
      //   tenant_inactive 는 사용 제한 페이지로, 그 외(account_inactive)는 로그인으로.
      case 'auth_error': {
        // 재연결 영구 중단 — 같은 토큰으로 다시 붙어도 결과는 같다
        authRejected.current = true
        clearTimeout(reconnectTimer.current)
        try {
          window._atLogoutFlag = true
          localStorage.removeItem('at_token')
          localStorage.removeItem('at_user')
          sessionStorage.removeItem('at_token_s')
          window._atLogoutFlag = false
        } catch (_) {}
        if (data.reason === 'tenant_inactive') {
          window.location.href =
            `/talk/restricted?tenant=${encodeURIComponent(data.tenantName || '')}`
        } else {
          window.location.href = '/talk/login'
        }
        break
      }

      case 'online_users':
        setOnlineUsers(data.users)
        // [NEW 2026-04-24] 상태 맵도 함께 동기화
        if (data.statuses) useStore.getState().setUserStatuses(data.statuses)
        break

      // [NEW 2026-07-03] 시나리오 A — 한 방에 통화/강의 동시 진행 금지. 다른 타입이 진행 중이면
      //   서버가 입장을 차단 → 통화창 종료(기존 close 경로 재활용) + 사유 토스트.
      case 'join_blocked': {
        try {
          window.dispatchEvent(new CustomEvent('at:call_taken_over', { detail: data }))
          window.dispatchEvent(new CustomEvent('at:toast', { detail: {
            msg: data.reason || '이 방은 다른 통화/강의가 진행 중이라 입장할 수 없습니다.', type: 'info', duration: 6000 } }))
        } catch {}
        break
      }

      // [NEW 2026-06-25] 계정당 1세션(뺏기) — 다른 기기에서 통화/강의 접속 → 이 기기 세션 종료 통지
      case 'call_taken_over': {
        try {
          window.dispatchEvent(new CustomEvent('at:call_taken_over', { detail: data }))
          window.dispatchEvent(new CustomEvent('at:toast', { detail: {
            msg: '다른 기기에서 접속하여 이 기기의 통화/강의가 종료되었습니다.', type: 'info', duration: 6000 } }))
        } catch {}
        break
      }

      case 'user_status_changed':
        // [NEW 2026-04-24] 개별 사용자 상태 변경 (통화 시작/종료, 강의 시작/종료)
        useStore.getState().setUserStatus(data.userId, data.status)
        break

      case 'permissions_updated': {
        // [v3 2026-04-28] 관리자가 접근 정책을 변경했을 때 모든 활성 사용자에게 푸시
        //   서버: getPermissions(memberType) 결과 발송
        //   클라: user.permissions 갱신 → 즉시 UI 분기 변경 (재로그인 불필요)
        try {
          const st = useStore.getState()
          if (st.user && data.permissions) {
            const updatedUser = { ...st.user, permissions: data.permissions }
            st.setUser(updatedUser)
            // localStorage 도 동기화 (새로고침 시 유지)
            try { localStorage.setItem('at_user', JSON.stringify(updatedUser)) } catch (_) {}
            wsLog.log('[WS] permissions_updated 적용', data.permissions)
          }
        } catch (e) {
          wsLog.log('[WS] permissions_updated 처리 실패:', e?.message)
        }
        break
      }

      case 'msg_deleted': {
        // 서버에서 메시지 삭제 브로드캐스트 수신 → 모든 탭/창에 동기화
        const msgId = data.messageId || data.msgId
        const delRoomId = data.roomId
        if (msgId) {
          window.dispatchEvent(new CustomEvent('at:msgDeleted', {
            detail: { msgId, roomId: delRoomId, sourceWinId: null }
          }))
          // [FIX 2026-06-30] 삭제된 메시지가 첨부파일이면 우측 첨부파일함도 즉시 재조회
          //   (첨부함은 새 파일 도착 시에만 갱신됐어 삭제 후에도 파일이 남던 문제 수정)
          window.dispatchEvent(new CustomEvent('at:filesChanged', {
            detail: { roomId: delRoomId }
          }))
          // [CHANGE 2026-06-24] _last.id 비교는 server lastMessage 로 만든 _last 에 id 가 없어 실패.
          //   → 방 목록 재조회로 정확한 lastMessage('메시지가 삭제되었습니다') 반영. (디바운스 400ms)
          try { useStore.getState().markRoomMsgDeleted?.(delRoomId, msgId) } catch (_) {}
          try {
            if (window.__msgDelRefetchTimer) clearTimeout(window.__msgDelRefetchTimer)
            window.__msgDelRefetchTimer = setTimeout(() => {
              roomAPI.list().then(fresh => {
                if (fresh) useStore.getState().setRooms(fresh)
              }).catch(() => {})
            }, 400)
          } catch (_) {}
        }
        break
      }

      // [NEW 2026-09-15] 메시지 편집 브로드캐스트 수신 → 모든 탭/창에 동기화
      case 'msg_edited': {
        const eMsgId = data.messageId || data.msgId
        if (eMsgId) {
          window.dispatchEvent(new CustomEvent('at:msgEdited', {
            detail: { msgId: eMsgId, roomId: data.roomId, content: data.content,
                      editedAt: data.editedAt, sourceWinId: null }
          }))
          // 방 목록의 lastMessage 도 바뀔 수 있어 재조회 (삭제와 동일 규약, 디바운스 400ms)
          try {
            if (window.__msgEditRefetchTimer) clearTimeout(window.__msgEditRefetchTimer)
            window.__msgEditRefetchTimer = setTimeout(() => {
              roomAPI.list().then(fresh => {
                if (fresh) useStore.getState().setRooms(fresh)
              }).catch(() => {})
            }, 400)
          } catch (_) {}
        }
        break
      }

      case 'message': {
        wsLog.log('message roomId:', data.message?.roomId, 'type:', data.message?.type);
        // [FIX] 포커스된 창에서 메시지 수신 시 unread 즉시 0으로 유지
        if (data.message?.roomId) {
          const st = useStore.getState()
          const focusedId = st.focusedWindowId
          const isOpen = (st.openWindows||[]).some(w => w.id === data.message.roomId)
          const isMini = (st.openWindows||[]).some(w => w.id === data.message.roomId && w._minimized)
          if (isOpen && !isMini && focusedId === data.message.roomId) {
            // 포커스된 창 → 읽음으로 처리 (addMessage에서 이미 처리하나 안전하게 중복 처리)
            useStore.getState().clearUnread(data.message.roomId)
          }
        }
        // [FIX] invited 시스템 메시지: 내가 초대한 경우 중복 표시 방지
        // 서버가 방장에게도 broadcast하므로 내가 sender면 무시
        const msgData = data.message
        const myId = useStore.getState().user?.id
        if (msgData?.type === 'system' && msgData?.senderId === myId &&
            (msgData?.content || '').includes('님을 초대했습니다')) {
          // 방장 본인: 이미 로컬 messages에 있을 수 있으므로 중복 방지
          const already = useStore.getState().messages?.some(m => m.id === msgData?.id)
          if (already) break
        }
        // [call_channels] call_record는 서버에서 단일 생성 → 모두 addMessage
        if (data.message?.type === 'call_record' || data.message?.msg_type === 'call_record') {
          let _cd = {}; try { _cd = JSON.parse(data.message.content||'{}') } catch {}
          console.log('[📞 call_record 메시지 수신→addMessage]', { id: data.message.id, status: _cd.status, channelId: data.message.channelId })
        }
        addMessage(data.message)
        // [NEW 2026-06-26] 통화 초대 call_record(calling/ringing, 내가 발신 아님) 수신
        //   → pendingInvite 세팅 → 좌측 사이드바 하단 수신 알림카드 표시.
        //   (서버가 비강의 call_invite WS 중계를 건너뛰어도, 항상 broadcast 되는
        //    call_record 로 보강. 이미 세팅됨(call_invite 경로)면 유지)
        if (data.message?.type === 'call_record' || data.message?.msg_type === 'call_record') {
          try {
            const _ic = JSON.parse(data.message.content || '{}')
            const _isInvite = (_ic.status === 'calling' || _ic.status === 'ringing')
              && (_ic.callerId ? String(_ic.callerId) !== String(myId) : String(data.message.senderId) !== String(myId))
            console.log('[🔔배너디버그] call_record 수신', {
              roomId: data.message.roomId, status: _ic.status, callType: _ic.callType,
              callerId: _ic.callerId, isInvite: _isInvite,
              curPendingRoom: useStore.getState().pendingInvite?.roomId || null,
              activeCallRoomId: useStore.getState().activeCallRoomId || null,
            })
            if (_isInvite) {
              const _rid = data.message.roomId
              const _cur = useStore.getState().pendingInvite
              // [DEBUG 2026-07-03] _callPending 세팅 추적
              console.log('%c[🔵_callPending SET (call_record)]', 'color:#22c55e;font-weight:bold', {
                roomId: _rid, channelId: _ic.channelId || data.message.channelId || null,
                callType: _ic.callType, senderId: _ic.callerId || data.message.senderId,
                roomExists: (useStore.getState().rooms||[]).some(r => String(r.id)===String(_rid)),
              })
              if (!_cur || _cur.roomId !== _rid) {
                const _room2 = (useStore.getState().rooms || []).find(r => String(r.id) === String(_rid))
                useStore.setState(s => ({
                  // [FIX] _callPending 도 함께 세팅 — 활성방(해당 CFW 열림) 에서 CFW effect 가
                  //   _callPending===null 이면 pendingInvite 를 지워 카드가 안 뜨던 문제 방지.
                  rooms: (s.rooms || []).map(r => r.id === _rid
                    ? { ...r, _callPending: {
                        callType:   _ic.callType || 'voice',
                        senderName: data.message.senderName || '상대방',
                        senderId:   _ic.callerId || data.message.senderId,
                        micPolicy:  'user_choice',
                        inviteMessage: '',
                        targetUserId:  null,
                        // [DEBUG 2026-07-03] 초대 채널 추적 — 구 채널 ended 로 인한 오해제 진단용
                        channelId:  _ic.channelId || data.message.channelId || null,
                        _ts: Date.now(),
                      } }
                    : r),
                  pendingInvite: {
                    roomId:     _rid,
                    senderId:   _ic.callerId || data.message.senderId,
                    senderName: data.message.senderName || '상대방',
                    callType:   _ic.callType || 'voice',
                    channelId:  _ic.channelId || data.message.channelId || null,
                    isGroup:    _room2?.type === 'group',
                    roomName:   _room2?.name || '',
                    micPolicy:  null,
                    inviteMessage: '',
                    targetUserId:  null,
                    _ts: Date.now(),
                  },
                }))
              }
            }
            // [FIX 2026-07-03] 종료 상태(rejected/ended/cancelled/missed/no_answer) call_record 가
            //   '현재 초대 채널'과 같으면 _callPending 자동 해제 → 초대 카드가 stale 로 남아 방이
            //   '삭제된 것처럼' 보이던 문제 방지(닫기/취소로 살아나던 증상). 구 채널의 뒤늦은 종료는 무시.
            else if (['rejected','ended','cancelled','missed','no_answer'].includes(String(_ic.status))) {
              const _rid2   = data.message.roomId
              const _thisCh = _ic.channelId || data.message.channelId || null
              useStore.setState(s => {
                let cleared = false
                const rooms = (s.rooms || []).map(r => {
                  if (r.id !== _rid2 || !r._callPending) return r
                  const _pendCh = r._callPending.channelId
                  if (!_pendCh || !_thisCh || String(_pendCh) === String(_thisCh)) {
                    cleared = true
                    return { ...r, _callPending: null }
                  }
                  return r   // 구 채널 종료 → 현재 초대 유지
                })
                if (cleared) console.log('%c[🟢_callPending 자동해제 (종료 call_record)]', 'color:#22c55e;font-weight:bold', { roomId: _rid2, status: _ic.status, channelId: _thisCh })
                return { rooms, pendingInvite: s.pendingInvite?.roomId === _rid2 ? null : s.pendingInvite }
              })
            }
          } catch {}
        }
        if (push && s.messageNotify !== false) {
          const isOtherRoom = currentRoom?.id !== data.message?.roomId
          // [FIX] 내가 보낸 메시지(system_request 포함)는 알림 제외
          const isMySelf = String(data.message?.senderId) === String(myId)
          // [FIX Bug2] 1:1 요청 관련 시스템 메시지(거절/수락)는 별도 토스트로 처리 → notify 중복 제외
          const is1to1SysMsg = (data.message?.type || '').startsWith('direct_') || data.message?.type === 'system_request'
          // [FIX] 통화/녹취 관련 시스템 메시지 토스트 제외 — JSON content가 그대로 노출되는 문제 방지
          // [2026-06-21] 통화·강의 초대(call_record calling/ringing, 내가 발신 아님)는 OS/데스크탑 알림 허용
          let _isInviteCR = false, _inviteBody = ''
          if (data.message?.type === 'call_record' || data.message?.msg_type === 'call_record') {
            try {
              const _ic = JSON.parse(data.message.content || '{}')
              _isInviteCR = (_ic.status === 'calling' || _ic.status === 'ringing')
                && (_ic.callerId ? String(_ic.callerId) !== String(myId) : String(data.message.senderId) !== String(myId))
              _inviteBody = _ic.callType === 'lecture' ? '강의방에 초대했습니다' : '통화방에 초대했습니다'
            } catch {}
          }
          const isCallSysMsg = !_isInviteCR && ['call_record','video_invite','rec_saved','rec_share'].includes(data.message?.type || data.message?.msg_type)
          // [FIX] video_joined/video_left 시스템 메시지 토스트 차단 (통화 관련 중복 알림 방지)
          const isCallSystemMsg = data.message?.type === 'system' && (
            (data.message?.content || '').includes('통화') ||
            (data.message?.content || '').includes('음성') ||
            (data.message?.content || '').includes('요청하였습니다')
          )
          if (!isMySelf && !is1to1SysMsg && !isCallSysMsg && !isCallSystemMsg && (isOtherRoom || document.hidden)) {
            if (_isInviteCR) {
              // [CHANGE 2026-06-30] 통화·강의 초대 알림 제목 = 채팅방명(방 못 찾으면 발신자명).
              //   본문에 발신자 포함: "홍길동님이 통화방에 초대했습니다".
              const _invRoom  = (useStore.getState().rooms || []).find(r => String(r.id) === String(data.message?.roomId))
              const _invTitle = _invRoom?.name || data.message?.senderName || '초대'
              const _invSender = data.message?.senderName || '상대방'
              notify({ title: _invTitle, body: `${_invSender}님이 ${_inviteBody}`, tag: 'invite-' + data.message?.roomId, roomId: data.message?.roomId })
            } else {
            // [CHANGE 2026-06-16] 단체방 알림 식별명은 발신자명이 아니라 방이름. 발신자는 본문 앞에.
            const _room = (useStore.getState().rooms || []).find(r => String(r.id) === String(data.message?.roomId))
            const _isGroupRm = _room?.type === 'group'
            const sender  = _isGroupRm ? (_room?.name || data.message?.senderName || '메시지') : (data.message?.senderName || '메시지')
            const rawContent = (data.message?.content || '')
            const plainText = rawContent.replace(/<[^>]*>/g, '').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').trim()
            const _preview = plainText.length > 40 ? plainText.slice(0, 40) + '...' : plainText
            const body    = (_isGroupRm && data.message?.senderName) ? `${data.message.senderName}: ${_preview}` : _preview
            notify({ title: sender, body, tag: `msg-${data.message?.roomId}`, roomId: data.message?.roomId, kind: 'msg' })
            }
          }
        }
        break
      }

      case 'typing':
        setTyping(data.roomId, data.userId, data.username, data.isTyping)
        break

      // [NEW 2026-07-12] 방 프로필 이미지 변경 — 서버가 room_profile_updated 를 broadcast 하는데
      //   브라우저가 이를 무시해 아바타가 갱신되지 않았다(다른 사용자/다른 화면 미반영).
      //   → 방 목록을 재조회해 사이드바·채팅창·관리 패널 아바타를 한 번에 동기화.
      case 'room_profile_updated': {
        roomAPI.list()
          .then(fresh => { if (fresh) useStore.getState().setRooms(fresh) })
          .catch(() => {})
        window.dispatchEvent(new CustomEvent('at:roomProfileUpdated', {
          detail: { roomId: data.roomId, avatarUrl: data.avatarUrl ?? null },
        }))
        break
      }

      case 'room_created': {
        roomLog.log('room_created', data.room?.id, 'isNewRequest:', data.isNewRequest);
        // [FIX 2026-03-20] 대화창 자동 오픈 — 그룹채팅과 동일한 흐름
        // isNewRequest: true  → 수신자(B) — pending 상태로 추가, 알림 표시
        // isNewRequest: false → 생성자(A) — 방 추가 + 즉시 대화창 오픈 (setCurrentRoom)
        // isNewRequest=true: 수신자(B) pending
        // isNewRequest=false: 1:1 요청자(A) pending_sent
        // isNewRequest=undefined (그룹방): status 없음
        const roomToAdd = data.isNewRequest === true
          ? {
              ...data.room,
              status: 'pending',
              requesterName: data.requesterName,
              requesterId: data.room?.members?.find(id => id !== useStore.getState().user?.id),
            }
          : data.isNewRequest === false
          ? { ...data.room, status: data.room?.status || 'pending_sent' }
          : { ...data.room, status: undefined }  // 그룹방: status 제거
        // [Fix] request_cancelled 상태는 status 그대로 유지
        if (data.room?.status === 'request_cancelled') {
          Object.assign(roomToAdd, { status: 'request_cancelled' })
        }
        if (data.room?.status === 'pre_request') {
          Object.assign(roomToAdd, { status: 'pre_request' })
        }

        // [BUG-FIX] 재요청 시 중복 방 방지:
        // closed 상태이거나 id가 다른 동일 멤버의 direct 방이 이미 존재하면
        // 해당 방을 새 방 정보로 교체 (addRoom 하지 않음)
        const storeRooms = useStore.getState().rooms || []
        const newMembers = data.room?.members || []
        // [FIX 이슈3] 같은 멤버의 direct 방 찾기: id 같아도 처리 (중복 방지)
        // 동일 멤버 방 찾기: closed, pre_request, pending_sent 포함 — 중복 방지
        // [FIX] store.rooms + openWindows 모두에서 동일 멤버 방 검색
        const openWinRooms = (useStore.getState().openWindows||[]).map(w=>w.room).filter(Boolean)
        const allKnownRooms = [...storeRooms, ...openWinRooms.filter(r=>!storeRooms.find(s=>s.id===r.id))]
        const closedSameRoom = data.room?.type === 'direct'
          ? allKnownRooms.find(r =>
              r.type === 'direct' &&
              newMembers.length === 2 &&
              newMembers.every(m => r.members?.includes(m))
            )
          : null

        if (closedSameRoom) {
          // [FIX 이슈3] 기존 방(closed/동일 멤버) → 신규 방 데이터로 교체, 중복 방지
          const newStatus = data.room?.status === 'pre_request' ? 'pre_request'
            : data.room?.status === 'request_cancelled' ? 'request_cancelled'
            : data.isNewRequest === true ? 'pending'
            : data.isNewRequest === false ? 'pending_sent'
            : undefined
          // [FIX] 방 ID가 바뀐 경우(새 요청) 이전 방 메시지 제거 → B 화면에 A 이전 이력 안 보임
          const isNewRoomId = roomToAdd.id !== closedSameRoom.id
          useStore.setState(s => ({
            rooms: s.rooms
              // 기존 방 교체
              .map(r => r.id === closedSameRoom.id ? { ...roomToAdd, status: newStatus } : r)
              // 혹시 roomToAdd.id가 다른 방으로 별도 추가된 경우 제거 (중복 방지)
              .filter(r => !(r.id === roomToAdd.id && r.id !== closedSameRoom.id)),
            openWindows: (s.openWindows || []).map(w =>
              w.id === closedSameRoom.id
                ? { ...w, id: roomToAdd.id, room: { ...roomToAdd, status: newStatus } }
                : w
            ),
            // [FIX] 재요청 시 이전 방 메시지 항상 제거 (방 ID 동일해도 이전 이력 초기화)
            messages: (s.messages || []).filter(m => m.roomId !== closedSameRoom.id),
          }))
        } else {
          // 임시 pending 방이 있으면 제거 후 실제 방 추가
          const tempRoom = storeRooms.find(r => r._isPending &&
            r.members?.includes(data.room?.members?.find(id => id !== useStore.getState().user?.id))
          )
          if (tempRoom) {
            // 임시 방 제거 후 실제 방 추가
            useStore.setState(s => ({
              rooms: [roomToAdd, ...(s.rooms || []).filter(r => !r._isPending)],
            }))
          } else {
            const existingIdx = storeRooms.findIndex(r => r.id === roomToAdd.id)
            if (existingIdx >= 0) {
              useStore.setState(s => ({
                rooms: (s.rooms || []).map(r => r.id === roomToAdd.id ? { ...r, ...roomToAdd } : r)
              }))
            } else {
              addRoom(roomToAdd)
            }
          }
        }

        if (!data.isNewRequest) {
          // 생성자(A): status 강제 제거 (pending_sent → undefined)
          const cleanRoom = { ...roomToAdd, status: undefined }
          const wins = useStore.getState().openWindows || []
          const tempWin = wins.find(w => w.room?._isPending)
          if (tempWin) {
            // 임시 pending 창 → 실제 방으로 교체
            useStore.setState(s => ({
              openWindows: (s.openWindows || []).map(w =>
                w.room?._isPending ? { ...w, id: cleanRoom.id, room: cleanRoom } : w
              )
            }))
          } else if (wins.find(w => w.id === cleanRoom.id)) {
            // 이미 열린 창: status만 초기화 (덮어쓰지 않음)
            useStore.setState(s => ({
              openWindows: (s.openWindows || []).map(w =>
                w.id === cleanRoom.id
                  ? { ...w, room: { ...w.room, status: undefined, _isPending: false } }
                  : w
              )
            }))
          }
          // 새 창은 열지 않음 — startDirect/openWindow에서 이미 처리
        }

        if (data.isNewRequest && data.requesterName) {
          // [카카오 방식] 자동수락 — pending 대신 accepted로 저장해 "대기중" 누적 방지
          addNotifHistory({
            type:      'direct_request',
            direction: 'in',
            title:     `${data.requesterName}님이 1:1 채팅을 시작했습니다`,
            body:      '대화를 시작하세요.',
            status:    'accepted',
            roomId:    data.room?.id,
            senderName: data.requesterName,
          })
          // Toast는 direct_request 이벤트에서만 처리 — 중복 방지
          // (system_request 흐름: server가 direct_request + room_created 둘 다 발송)
        }
        break
      }

      // [p3 2026-10-01] 파트너 초대 수신 / 상태 변경(승인·거절) → 초대함 갱신
      case 'external_invite_received':
      case 'external_invite_updated':
        window.dispatchEvent(new CustomEvent('at:invite:refresh'))
        break

      case 'room_renamed':
        useStore.setState(s => ({
          rooms: (s.rooms || []).map(r =>
            r.id === data.roomId ? { ...r, name: data.name } : r
          ),
          currentRoom: s.currentRoom?.id === data.roomId
            ? { ...s.currentRoom, name: data.name }
            : s.currentRoom,
        }))
        break

      case 'room_avatar_updated':
        useStore.setState(s => ({
          rooms: (s.rooms || []).map(r =>
            r.id === data.roomId ? { ...r, avatar_base64: data.avatarUrl, avatarUrl: data.avatarUrl } : r
          ),
          openWindows: (s.openWindows || []).map(w =>
            w.id === data.roomId
              ? { ...w, room: { ...(w.room || {}), avatar_base64: data.avatarUrl, avatarUrl: data.avatarUrl } }
              : w
          ),
        }))
        break

      case 'note_received':
        // [FIX 2] 받은함 배지 즉시 갱신
        setNoteUnread(data.unreadCount)
        if (push && s.noteNotify !== false) {
          notify({
            title: `쪽지 도착 — ${data.senderName || '알 수 없음'}`,
            body:  '새 쪽지가 도착했습니다.',
            tag:   'note',
            kind:  'note',
            clickTarget: 'notes',
          })
        }
        break

      // [FIX 이슈2] 수신자가 읽었을 때 — 발신자 수신확인 실시간 반영
      case 'note_read':
        // 현재 쪽지 modal이 receipt 탭을 보고 있다면 refresh 트리거
        useStore.setState(s => ({ noteReadTick: (s.noteReadTick || 0) + 1 }))
        break

      // [FIX 1-C] 발송취소 — 수신자 받은함에서 즉시 제거
      case 'note_cancelled':
        useStore.setState(s => ({ noteCancelledId: data.noteId }))
        break

      // [FIX 2] 발송취소 후 수신자 미읽음 카운트 동기화
      case 'note_unread_sync':
        setNoteUnread(data.unreadCount)
        break


      case 'user_updated': {
        // SSO 자동 등록/갱신 시 서버가 같은 테넌트 온라인 멤버에게 broadcast
        // → mergeUsers 호출로 주소록·채팅 탭 카운트 즉시 반영
        if (data.user) {
          mergeUsers([data.user])
          console.log('[WS] user_updated: 주소록 갱신', data.user.email, data.user.id)
        }
        break
      }

      case 'user_visibility_changed': {
        // [NEW 2026-07-22] 재정리 #4 — 상대(또는 본인)의 외부공개 전환을 실시간 반영.
        //   store.users[]의 isExternalVisible 갱신 → 주소록 '외부비공개' 뱃지·대화/쪽지 활성
        //   상태가 즉시 re-render. 본인이면 store.user + localStorage 도 동기화.
        const _iev = data.isExternalVisible !== false
        patchUser(data.userId, { isExternalVisible: _iev })
        const _cur = useStore.getState().user
        if (_cur && String(_cur.id) === String(data.userId)) {
          const _next = { ..._cur, isExternalVisible: _iev }
          if (data.tenantExternalVisible !== undefined) _next.tenantExternalVisible = data.tenantExternalVisible !== false
          useStore.setState(() => ({ user: _next }))
          try { localStorage.setItem('at_user', JSON.stringify(_next)) } catch (_) {}
        }
        // [FIX 2026-07-22] 동기화 복구 — 주소록 새로고침 트리거를 다시 발생시킨다.
        //   이전에 이 트리거를 제거했더니 '동기화 자체가 안 되는' 회귀가 생겼다.
        //   비공개 전환 회원이 목록에서 사라지던 문제는 ChatPage 의 at:contacts:refresh
        //   핸들러가 이제 accepted/차단 기존 회원을 승계(keepPrev)하므로 재발하지 않는다.
        //   patchUser(즉시 반영) + 새로고침(서버 최신값) 이중 반영.
        try { window.dispatchEvent(new CustomEvent('at:contacts:refresh')) } catch (_) {}
        break
      }

      case 'user_profile_updated': {
        const patch = {}
        if (data.avatarUrl !== undefined) patch.avatarUrl = data.avatarUrl
        if (data.username  !== undefined) patch.username  = data.username
        // store.users[] 갱신 — 모든 채팅창·주소록·버블 아바타 자동 re-render
        patchUser(data.userId, patch)
        // 자신의 프로필 변경인 경우 store.user + localStorage 동시 갱신
        // [SYNC FIX] 기존: useStore.setState만 → 탭 새로고침 시 at_user 구버전으로 복원
        //            변경: localStorage도 동시 갱신 → 새로고침 후에도 최신 프로필 유지
        const currentUser = useStore.getState().user
        if (currentUser && String(currentUser.id) === String(data.userId)) {
          const nextUser = { ...currentUser, ...patch }
          useStore.setState(() => ({ user: nextUser }))
          try { localStorage.setItem('at_user', JSON.stringify(nextUser)) } catch (_) {}
        }
        break
      }

      case 'room_added': {
        // [FIX 2026-05-25] 자동 수락 — 서버가 이미 room_members에 추가 완료
        const currentUser2 = useStore.getState().user
        const isSelfAdd = String(data.inviterId) === String(currentUser2?.id)
        if (!isSelfAdd) {
          const roomName2   = data.roomName || '채팅방'
          // inviterName: 서버가 userDisplayName 처리한 값 우선, 없으면 '알 수 없음'
          const inviterName2 = (data.inviterName && data.inviterName !== '누군가')
            ? data.inviterName : '알 수 없음'
          const alertMsg = `"${roomName2}" 그룹방에 초대되었습니다`

          // 1. 채팅 목록 추가 + unread Map에 1 설정 (안읽음 탭 + 배지 반영)
          useStore.setState(s => {
            const exists = (s.rooms||[]).find(r => r.id === data.roomId)
            const unread = new Map(s.unread instanceof Map ? s.unread : new Map())
            if (!unread.has(data.roomId)) unread.set(data.roomId, 1)
            if (exists) {
              return {
                unread,
                rooms: (s.rooms||[]).map(r => r.id === data.roomId
                  ? { ...r, _invitedNew: true, _inviterName: inviterName2, name: roomName2 }
                  : r
                )
              }
            } else {
              const newRoom = {
                id: data.roomId, name: roomName2, type: 'group',
                scope: 'tenant', members: data.members || [],
                unreadCount: 0, _invitedNew: true, _inviterName: inviterName2,
              }
              return { unread, rooms: [...(s.rooms||[]), newRoom] }
            }
          })

          // 2. 인앱 토스트 — "XXX 그룹방에 초대되었습니다"
          useStore.getState().addInAppToast({
            kind:   'group_invite',
            title:  inviterName2,
            body:   alertMsg,
            roomId: data.roomId,
            tag:    `room-added-${data.roomId}`,
          })

          // 3. 알림 이력 기록
          addNotifHistory({
            type:          'group_invite',
            direction:     'in',
            title:         inviterName2,
            body:          alertMsg,
            status:        'accepted',
            roomId:        data.roomId,
            senderName:    inviterName2,
            senderCompany: data.inviterTenant || '',
          })

          // 4. OS 푸시 알림
          if (push && s.inviteNotify !== false) {
            notify({
              title: inviterName2,
              body:  alertMsg,
              tag:   `room-added-${data.roomId}`,
            })
          }
        }
        break
      }

      case 'room_invitation': {
        // 자신이 초대한 경우 알림 제외
        const currentUser = useStore.getState().user
        const isSelfInvite = data.invitation?.inviterId &&
          String(data.invitation.inviterId) === String(currentUser?.id)
        // [FIX] 초대자 본인도 패널 즉시 갱신
        if (isSelfInvite && data.invitation?.roomId) {
          // [FIX] 초대자 패널 즉시 갱신
          window.dispatchEvent(new CustomEvent('at:room:invited:force', {
            detail: { roomId: String(data.invitation.roomId) }
          }))
        }

        // [FIX 2026-05-25] room_added(자동수락)로 처리하므로 room_invitation은 무시
        // isSelfInvite 패널 갱신만 유지
        break
      }

      case 'direct_request':
        // [카카오 방식] 자동수락 — pending 추가 없이 accepted 이력만 저장
        addNotifHistory({
          type:        'direct_request',
          direction:   'in',
          title:       `${data.request.requesterName}님이 1:1 채팅을 시작했습니다`,
          body:        data.request.requesterTenant || '외부 조직',
          status:      'accepted',
          requesterId: data.request.requesterId,
          senderName:  data.request.requesterName,
          senderCompany: data.request.requesterTenant || '',
        })
        // OS 알림만 — 수락/거절은 대화창 PendingAcceptBar에서 처리
        notify({
          title:     `${data.request.requesterName}님이 1:1 채팅을 요청했습니다`,
          body:      data.request.requesterTenant || '1:1 대화 요청',
          tag:       `direct-req-${data.request.requesterId}`,
          skipInApp: true,
        })
        // 토스트 없음 — direct_status_changed(pending)이 대화창을 오픈하므로 충분
        break

      case 'direct_request_result': { // direction='out' result
        wsLog.log('direct_request_result action:', data.action, 'roomId:', data.roomId);
        // 내가 보낸 요청에 대한 응답 (요청자 A 수신)
        const store = useStore.getState()
        if (data.action === 'accepted') {
          // 상대가 수락 → 방 추가 + 채팅창 즉시 오픈 + 인앱 알림
          if (data.room) {
            store.addRoom(data.room)
            // 수락된 방을 플로팅 창으로 오픈 (기존 pending 창 교체 또는 신규 추가)
            useStore.setState(s => {
              const wins = s.openWindows || []
              // pending 임시 창 교체
              const hasPending = wins.find(w =>
                w.room?._isPending &&
                data.room.members?.every(id => w.room?.members?.includes(id))
              )
              if (hasPending) {
                return { openWindows: wins.map(w =>
                  w.room?._isPending ? { id: data.room.id, room: data.room } : w
                )}
              }
              // 이미 열린 창이면 room 업데이트
              if (wins.find(w => w.id === data.room.id)) {
                return { openWindows: wins.map(w =>
                  w.id === data.room.id ? { ...w, room: data.room } : w
                )}
              }
              return { openWindows: [...wins, { id: data.room.id, room: data.room }] }
            })
          }
          store.addInAppToast({
            title: `${data.targetName}님이 1:1 채팅 요청을 수락했습니다`,
            body:  '대화창이 열렸습니다.',
            tag:   `direct-accepted-${data.targetId}`,
          })
        } else if (data.action === 'accepted_self') {
          if (data.room) {
            // [BUG-FIX] B(수락자) 본인: 이미 pending 방이 교체된 경우 중복 addRoom 방지
            const existing = (store.rooms||[]).find(r =>
              r.id === data.room.id ||
              (r.type === 'direct' && data.room.members?.every(m => r.members?.includes(m)))
            )
            if (existing) {
              // 기존 방 status만 초기화 (id 교체 포함)
              useStore.setState(s => ({
                rooms: s.rooms.map(r =>
                  (r.id === data.room.id || r.id === existing.id)
                    ? { ...data.room, status: undefined }
                    : r
                ),
                openWindows: (s.openWindows||[]).map(w =>
                  (w.id === data.room.id || w.id === existing.id)
                    ? { ...w, id: data.room.id, room: { ...data.room, status: undefined } }
                    : w
                ),
              }))
            } else {
              store.addRoom(data.room)
            }
          }
        } else if (data.action === 'rejected') {
          notify({
            title: `${data.targetName}님이 채팅 요청을 거절했습니다`,
            body:  '재요청하거나 다른 방법으로 연락해보세요.',
            tag:   `direct-rejected-${data.targetId}`,
            skipInApp: true,
          })
          addNotifHistory({
            type:      'direct_rejected',
            direction: 'out',
            title:     `${data.targetName}님이 요청을 거절했습니다`,
            body:      '1:1 채팅 요청이 거절되었습니다.',
            status:    'rejected',
            senderName: data.targetName,
          })
          store.addInAppToast({
            title: `${data.targetName}님이 요청을 거절했습니다`,
            body: '재초청하려면 대화창에서 요청하세요.',
            tag: `direct-rejected-${data.targetId}`,
          })
          // [FIX Bug1] 플로팅 창에 거절 상태 반영 — roomId 우선, fallback은 member 기반
          // [카카오톡 방식] 거절 → 대화창 시스템 메시지로 표시 + 방 상태 closed 처리
          const rejRoomId = data.roomId || (() => {
            const r = (useStore.getState().rooms||[]).find(r =>
              r.members?.includes(data.targetId) && r.type === 'direct'
            )
            return r?.id
          })()
          if (rejRoomId) {
            // 시스템 메시지 추가
            addMessage({
              id: `sys_rejected_${Date.now()}`,
              roomId: rejRoomId,
              type: 'system',
              content: `${data.targetName || '상대방'}님이 대화 요청을 거절했습니다.`,
              createdAt: new Date().toISOString(),
            })
            // 방 상태 closed 처리
            useStore.setState(s => ({
              rooms: (s.rooms||[]).map(r =>
                r.id === rejRoomId ? { ...r, status: 'closed' } : r
              ),
              openWindows: (s.openWindows||[]).map(w =>
                w.id === rejRoomId ? { ...w, room: { ...w.room, status: 'closed' } } : w
              ),
            }))
            window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
          }
        }
        break
      }

      case 'room_accepted': {
        roomLog.log('room_accepted roomId:', data.roomId, 'by:', data.accepterName);
        // OS 알림 (A 요청자에게)
        if (data.accepterId !== useStore.getState().user?.id) {
          notify({
            title: `${data.accepterName}님이 채팅 요청을 수락했습니다`,
            body:  '대화를 시작해보세요!',
            tag:   `room-accepted-${data.roomId}`,
            skipInApp: true,
          })
        }
        // 수락 → rooms + openWindows 모두 status 초기화 (pending → open)
        useStore.setState(s => {
          const clearRoom = r => ({ ...r, status: undefined, requesterName: undefined, created_by: null })
          return {
            rooms: (s.rooms || []).map(r =>
              r.id === data.roomId ? clearRoom(r) : r
            ),
            currentRoom: s.currentRoom?.id === data.roomId
              ? clearRoom(s.currentRoom)
              : s.currentRoom,
            // 플로팅창 room 상태도 업데이트 → isDisabled 해제 → 메시지 전송 가능
            openWindows: (s.openWindows || []).map(w =>
              w.id === data.roomId
                ? { ...w, room: clearRoom(w.room) }
                : w
            ),
          }
        })
        // [FIX 중복창] A(요청자)만 창 추가 — B(수락자)는 이미 pending 창 있음
        if (data.roomId) {
          const stateNow = useStore.getState()
          const myId = stateNow.user?.id
          const iAmAccepter = data.accepterId === myId
          const wins = stateNow.openWindows || []
          const hasWin = wins.some(w => w.id === data.roomId)
          if (hasWin) {
            // 이미 열린 창: status만 초기화
            useStore.setState(s => ({
              openWindows: (s.openWindows||[]).map(w =>
                w.id === data.roomId
                  ? { ...w, room: { ...w.room, status: undefined, _isPending: false } }
                  : w
              )
            }))
          } else if (!iAmAccepter) {
            // 요청자(A)만 창 추가
            const acceptedRoom = (stateNow.rooms||[]).find(r => r.id === data.roomId)
            if (acceptedRoom) {
              useStore.setState(s => ({
                openWindows: [...(s.openWindows||[]), { id: data.roomId, room: { ...acceptedRoom, status: undefined } }]
              }))
            }
          }
          // 메시지 전체 재조회 → store.messages에 주입 → subscribe 감지
          // [BUG-FIX] 수락자(B) 본인은 생략 — MessageList 마운트 시 자체 로딩하므로 중복 방지
          if (!iAmAccepter) {
            http.get(`/rooms/${data.roomId}/messages`).then(msgs => {
              if (!msgs?.length) return
              useStore.setState(s => {
                const existing = new Set((s.messages||[]).map(m=>m.id).filter(Boolean))
                const fresh = (msgs||[]).filter(m => !existing.has(m.id))
                return fresh.length ? { messages: [...(s.messages||[]), ...fresh] } : {}
              })
            }).catch(() => {})
          }
        }
        addNotifHistory({
          type:      'direct_accepted',
          direction: 'out',
          title:     `${data.accepterName}님이 채팅 요청을 수락했습니다`,
          body:      '대화를 시작하세요!',
          status:    'accepted',
          roomId:    data.roomId,
          senderName: data.accepterName,
        })
        useStore.getState().addInAppToast({
          title: `${data.accepterName}님이 채팅 요청을 수락했습니다`,
          body: '대화를 시작하세요!',
          tag: `room-accepted-${data.roomId}`,
        })
        // [FIX] store token 우선 — localStorage.clear() 후에도 인메모리 토큰으로 동작
        {
          const _t = useStore.getState().token || localStorage.getItem('at_token') || ''
          if (_t) fetch('/talk/api/rooms/unread-counts', { headers: { Authorization: `Bearer ${_t}` } })
            .then(r => r.json()).then(counts => {
              if (counts && typeof counts === 'object') {
                useStore.setState(s => {
                  const unread = s.unread instanceof Map ? new Map(s.unread) : new Map(Object.entries(s.unread || {}))
                  const openIds = new Set((s.openWindows||[]).map(w => w.id))
                  Object.entries(counts).forEach(([rid, cnt]) => { if (!openIds.has(rid)) unread.set(rid, cnt) })
                  return { unread }
                })
              }
            }).catch(e => console.error('[UNREAD] room_accepted 오류:', e))
        }
        break
      }

      case 'read_sync': {
        // 다른 탭/기기에서 읽음 처리 → 해당 방 배지 즉시 제거
        // [FIX] 본인이 보낸 read_sync는 무시 — 다른 기기에서 내가 읽어도 배지 유지
        const { roomId: rsRoomId } = data
        const rsReaderId = data.userId || data.readerId
        const myUserId = useStore.getState().user?.id
        // [FIX] 본인이 읽은 경우만 배지 삭제 — 타인(A)이 읽어도 나(B) 배지 유지
        const isMySelf = rsReaderId && myUserId
          ? String(rsReaderId) === String(myUserId)
          : false
        // [READDBG 2026-06-11] read_sync 원본 WS 수신 로깅. 켜기: window.__READDBG=true
        if (typeof window !== 'undefined' && window.__READDBG) {
          console.log('[READDBG][ws read_sync]', { roomId: rsRoomId, readerId: rsReaderId ?? null, me: myUserId, isMySelf })
        }
        // 배지 삭제 — 내가 읽은 경우만
        if (rsRoomId && isMySelf) {
          useStore.setState(s => {
            const unread = s.unread instanceof Map ? new Map(s.unread) : new Map(Object.entries(s.unread || {}))
            unread.delete(rsRoomId)
            const rc = new Map(s.recentlyCleared || new Map())
            rc.set(rsRoomId, Date.now())
            return { unread, recentlyCleared: rc }
          })
        }
        // 말풍선 읽음 카운트 업데이트 — 누가 읽든 처리 (A가 읽어도 말풍선에 반영)
        if (rsRoomId) {
          window.dispatchEvent(new CustomEvent('at:read:sync', { detail: {
            roomId: rsRoomId,
            readerId: data.userId || data.readerId,
            messageIds: data.messageIds || data.message_ids || null,
          }}))
        }
        break
      }

      case 'call_channel_update': {
        // 서버에서 call_record 메시지가 업데이트됨 (status 변경 또는 downloadUrl 주입)
        const updatedMsg = data.message
        if (!updatedMsg) break

        let crStatus = ''
        try { crStatus = JSON.parse(updatedMsg.content || '{}').status || '' } catch {}
        console.log('[📞 call_channel_update 수신]', { id: updatedMsg.id, status: crStatus, roomId: updatedMsg.roomId, channelId: data.channelId })
        const isFinal = ['cancelled','rejected','missed','ended'].includes(crStatus)
        const callUpdateRoomId = updatedMsg.roomId

        // store 상태 갱신 (_callPending, videoParticipants 등)
        useStore.setState(s => {
          if (isFinal && callUpdateRoomId) {
            console.log('[📞 call_channel_update → _callPending null]', { status: crStatus, roomId: callUpdateRoomId })
            // [DEBUG 2026-07-03] 구 채널 ended 가 신 채널 초대(_callPending)를 지우는지 진단.
            const _pendRoom = (s.rooms||[]).find(r => String(r.id)===String(callUpdateRoomId))
            const _pendCh   = _pendRoom?._callPending?.channelId || null
            const _thisCh   = data.channelId || updatedMsg.channelId || updatedMsg.channel_id || null
            console.log('%c[🔴_callPending CLEAR (call_channel_update)]', 'color:#ef4444;font-weight:bold', {
              roomId: callUpdateRoomId, status: crStatus,
              pendingChannelId: _pendCh, thisChannelId: _thisCh,
              hadPending: !!_pendRoom?._callPending,
              '⚠️구채널로_초대해제됨?': !!(_pendCh && _thisCh && String(_pendCh)!==String(_thisCh)),
            })
            const _tNew = new Date(updatedMsg.createdAt || updatedMsg.created_at || 0).getTime()
            return {
              rooms: (s.rooms||[]).map(r => {
                if (r.id !== callUpdateRoomId) return r
                // [FIX 2026-06-18] 통화 종료/취소/거부/부재중 시, 갱신 메시지가 방의 최신(_last)과
                //   같거나 더 최신이면 _last 도 교체 → 목록 미리보기가 버블과 동기화.
                //   (기존: call_channel_update 가 _last 를 안 바꿔 목록이 이전 상태(예: 완료)로 남던 버그)
                const cur = r._last
                const _tCur = new Date(cur?.createdAt || cur?.created_at || 0).getTime()
                const isLatest = !cur || String(cur.id) === String(updatedMsg.id) || _tNew >= _tCur
                return { ...r, _callPending: null, ...(isLatest ? { _last: { ...(cur||{}), ...updatedMsg } } : {}) }
              }),
              videoParticipants: { ...(s.videoParticipants||{}), [callUpdateRoomId]: 0 },
              videoCallTypes:    { ...(s.videoCallTypes||{}),    [callUpdateRoomId]: {} },
            }
          }
          return {}
        })

        // [핵심 수정] _msgBus로 CFW에 call_record 업데이트 전달
        // CFW는 store.messages가 아닌 _msgBus를 구독하므로 반드시 이벤트 발행 필요
        // channelId를 포함시켜 CFW 중복제거 로직(channel_id 기반 교체)이 동작하도록 함
        if (typeof window !== 'undefined') {
          const busMsg = {
            ...updatedMsg,
            type:     updatedMsg.type     || updatedMsg.msg_type || 'call_record',
            msg_type: updatedMsg.msg_type || updatedMsg.type     || 'call_record',
            channelId: data.channelId || updatedMsg.channelId || updatedMsg.channel_id,
          }
          console.log('[📞 _msgBus 발행 (call_channel_update)]', { id: busMsg.id, status: crStatus, channelId: busMsg.channelId })
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('_msgBus', { detail: busMsg }))
          }, 50)
        }

        // DOM 이벤트 발행 → CFW ringtone/popup 정리
        if (isFinal && callUpdateRoomId) {
          if (['cancelled','rejected','missed'].includes(crStatus)) {
            window.dispatchEvent(new CustomEvent('at:callCleanup', { detail: { roomId: callUpdateRoomId } }))
          }
        }
        break
      }

      case 'call_recording_ready': {
        // [NEW 2026-06-21] 시스템 녹취 저장 완료 → 해당 채널 말풍선이 다운로드 버튼을 표시하도록 알림
        if (data.channelId) {
          window.dispatchEvent(new CustomEvent('at:recordingReady', { detail: { channelId: data.channelId } }))
        }
        break
      }

      case 'rec_record_ready': {
        // [NEW 2026-06-25] 사용자녹취 완료 push(본인 한정) → 채팅에 '녹화' 말풍선 추가
        const _recMyId = useStore.getState().user?.id
        if (data.recordingId && data.roomId) {
          addMessage({
            id: `rec-${data.recordingId}`,
            roomId: data.roomId,
            senderId: _recMyId,
            type: 'rec_record',
            msg_type: 'rec_record',
            content: JSON.stringify({
              recordingId: data.recordingId,
              durationSec: data.durationSec,
              ownerName: data.ownerName,
            }),
            createdAt: new Date().toISOString(),
          })
        }
        break
      }

      case 'call_invite_notice': {
        // [NEW 2026-06-21] 통화 초대 알림(비-링잉) — 작은 토스트 표시.
        //   채팅의 '입장' 말풍선과 함께, 다른 방을 보고 있어도 초대를 알 수 있게 함.
        const _nMyId = useStore.getState().user?.id
        if (data.callerId && data.callerId === _nMyId) break
        // [CHANGE 2026-07-01] 중복 배너 제거 — 좌하단 pendingInvite 카드(상시표시)와 겹치던
        //   '~에 초대했습니다.' 토스트 삭제. 통화/강의 초대 배너는 카드 1개로 단일화.
        // [FIX 2026-06-29] 강의/통화 초대 배너(GlobalCallInviteBanner)도 함께 띄운다.
        //   기존엔 토스트만 띄워, call_record broadcast 가 유실/지연되면 강의 초대 배너가
        //   아예 안 뜨는 문제가 있었다. pendingInvite 가 비어 있으면 이 알림으로 세팅해
        //   '어느 화면에서건' 큰 배너가 뜨도록 보강. (이미 세팅됐으면 유지 — 중복 방지)
        try {
          const _rid = data.roomId
          if (_rid) {
            const _cur = useStore.getState().pendingInvite
            console.log('[🔔배너디버그] call_invite_notice 수신', {
              roomId: _rid, callType: data.callType, callerId: data.callerId,
              curPendingRoom: _cur?.roomId || null,
              willSet: !_cur || _cur.roomId !== _rid,
              activeCallRoomId: useStore.getState().activeCallRoomId || null,
            })
            // [CHANGE 2026-07-01] 새 초대가 오면 기존 배너 교체(강의→통화 등) — 최신 1개만 유지.
            //   동일 초대(같은 방·타입·발신자)만 중복 rebuild 방지.
            const _newCt = data.callType || 'voice'
            const _sameInvite = _cur && _cur.roomId === _rid && _cur.callType === _newCt && _cur.senderId === data.callerId
            if (!_sameInvite) {
              const _room2 = (useStore.getState().rooms || []).find(r => String(r.id) === String(_rid))
              useStore.setState(s => ({
                // [FIX 2026-06-29] _callPending 도 함께 세팅 — call_record 핸들러와 동일.
                //   활성방(초대받은 방의 채팅창 열림)에서 CFW effect 가 _callPending===null 이면
                //   pendingInvite 를 지워 배너(통화·강의)가 안 뜨던 문제 방지.
                rooms: (s.rooms || []).map(r => String(r.id) === String(_rid)
                  ? { ...r, _callPending: {
                      callType:   data.callType || 'voice',
                      senderName: data.callerName || '상대방',
                      senderId:   data.callerId,
                      micPolicy:  'user_choice',
                      inviteMessage: '',
                      targetUserId:  null,
                      _ts: Date.now(),
                    } }
                  : r),
                pendingInvite: {
                  roomId:     _rid,
                  senderId:   data.callerId,
                  senderName: data.callerName || '상대방',
                  callType:   data.callType || 'voice',
                  channelId:  data.channelId || null,
                  isGroup:    (data.isGroup === true || data.isGroup === 'true') || _room2?.type === 'group',
                  roomName:   (data.roomName || '').trim() || _room2?.name || '',
                  micPolicy:  null,
                  inviteMessage: '',
                  targetUserId:  null,
                  _ts: Date.now(),
                },
              }))
            }
          }
        } catch {}
        break
      }

      case 'call_accepted_sync': {
        // 수신자가 수락 → 발신자 ringtone 즉시 중지 + _callPending 제거 + _ringing 제거
        const { roomId: acRoomId } = data
        const _myIdSync = useStore.getState().user?.id
        console.log('[📞 call_accepted_sync 수신]', { roomId: acRoomId, acceptedBy: data.acceptedBy, myId: _myIdSync })
        // [FIX] 내가 수락한 경우(acceptedBy===myId) → 발신자용 이벤트이므로 무시
        if (data.acceptedBy && data.acceptedBy === _myIdSync) {
          console.log('[📞 call_accepted_sync 무시 - 본인 수락]')
          break
        }
        if (acRoomId) {
          console.log('%c[🔴_callPending CLEAR (call_accepted_sync)]', 'color:#ef4444;font-weight:bold', { roomId: acRoomId, acceptedBy: data.acceptedBy })
          useStore.setState(s => ({
            rooms: (s.rooms||[]).map(r => r.id === acRoomId ? { ...r, _callPending: null } : r),
            videoParticipants: { ...(s.videoParticipants||{}), [acRoomId]: 1 },
            videoCallTypes:    { ...(s.videoCallTypes||{}),    [acRoomId]: {} },
          }))
          // CFW ringtone.stop() + 수락 상태 반영
          window.dispatchEvent(new CustomEvent('at:callAccepted', { detail: { roomId: acRoomId, acceptedBy: data.acceptedBy } }))
        }
        break
      }

      case 'video_participants_update': {
        // 채팅방 헤더 아이콘 갱신: count + callTypes(음성/영상 구분)
        const { roomId: vpRoomId, count, userIds, callTypes } = data
        if (vpRoomId) {
          useStore.setState(s => {
            const prevTypes = (s.videoCallTypes || {})[vpRoomId] || {}
            // [FIX] ringing 상태 보존: 서버 업데이트가 클라이언트 ringing 상태를 덮어쓰지 않도록
            const isRinging = Object.values(prevTypes).includes('ringing')
            const nextTypes = isRinging
              ? { ...(callTypes || {}), _ringing: 'ringing' }
              : (callTypes || {})
            // [NEW 2026-07-03] count=0(방에 미디어 세션 아무도 없음) → '강의중' 표시도 해제.
            //   비정상 종료(연결 끊김 등)로 '강의 종료' 시스템 메시지가 안 와 lectureActiveRooms 가
            //   잔존하던 문제 방지. (ringing(-1) 은 제외)
            const _mediaCleared = !isRinging && (count || 0) <= 0
            const _nextLecture = _mediaCleared
              ? (() => { const n = { ...(s.lectureActiveRooms || {}) }; delete n[vpRoomId]; return n })()
              : (s.lectureActiveRooms || {})
            return {
              videoParticipants: {
                ...(s.videoParticipants || {}),
                [vpRoomId]: isRinging ? -1 : count,
              },
              videoCallTypes: {
                ...(s.videoCallTypes || {}),
                [vpRoomId]: nextTypes,
              },
              lectureActiveRooms: _nextLecture,
            }
          })
        }
        break
      }

      case 'erp_alert':
        // [개선] 알림센터 시스템 탭으로 전달
        window.dispatchEvent(new CustomEvent('at:erp_alert', { detail: data }))
        if (push) {
          notify({
            title: 'ERP 동기화 오류',
            body:  `오류 ${data.errorCount}건 발생 — 모니터링 탭을 확인해주세요`,
            tag:   'erp-alert',
            url:   location.origin + '/ADMIN',
          })
        }
        break

      case 'kicked':
        wsLog.log('kicked roomId:', data.roomId, 'by:', data.kickerName||'1:1거절');
        // [FIX 2026-06-03] 강퇴당한 본인 — 방을 즉시 삭제하지 않고 _kicked 표시.
        //   → 채팅창에 "내보내졌습니다" 안내 + 입력창 자동 비활성화 (카카오톡 방식)
        //   kickerName이 없으면 1:1 거절(방 삭제) 케이스 → 기존대로 조용히 제거
        if (data.kickerName && data.roomName) {
          useStore.setState(s => ({
            rooms: (s.rooms||[]).map(r =>
              r.id === data.roomId
                ? { ...r, _kicked: true, status: 'kicked', _kickerName: data.kickerName }
                : r
            ),
            openWindows: (s.openWindows||[]).map(w =>
              w.id === data.roomId
                ? { ...w, room: { ...w.room, _kicked: true, status: 'kicked', _kickerName: data.kickerName } }
                : w
            ),
            currentRoom: s.currentRoom?.id === data.roomId
              ? { ...s.currentRoom, _kicked: true, status: 'kicked', _kickerName: data.kickerName }
              : s.currentRoom,
          }))
          // [개선] 알림센터 시스템 탭으로 전달
          window.dispatchEvent(new CustomEvent('at:kicked', { detail: data }))
          setKickedAlert({
            roomId:     data.roomId,
            roomName:   data.roomName,
            kickerName: data.kickerName,
          })
        } else {
          // 1:1 거절 등 — 방 제거
          removeRoom(data.roomId)
          setCurrentRoom(null)
        }
        break

      case 'member_removed':
        if (data.members) updateRoomMembers(data.roomId, data.members)
        setGroupSettingsBadge(data.roomId, true)
        // [FIX 2026-05-25] 멤버 나가기 후 자동 갱신된 방 이름 반영
        if (data.newName) {
          useStore.setState(s => ({
            rooms: (s.rooms||[]).map(r =>
              r.id === data.roomId ? { ...r, name: data.newName } : r
            ),
            currentRoom: s.currentRoom?.id === data.roomId
              ? { ...s.currentRoom, name: data.newName } : s.currentRoom,
            openWindows: (s.openWindows||[]).map(w =>
              w.id === data.roomId
                ? { ...w, room: { ...w.room, name: data.newName } } : w
            ),
          }))
        }
        break

      // ── ② 채팅방 나가기 플로우: 상대방(B)이 받는 이벤트 ──
      case 'member_left':
        // 상대방이 나감 → 남아있는 사람 화면: status=closed + 재요청 배너
        // (room_closed와 중복 처리 방지 — member_left로 통일)
        // [FIX] partnerName이 오면 room.name도 갱신 (본인 이름으로 표시되던 버그 수정)
        useStore.setState(s => ({
          rooms: (s.rooms || []).map(r =>
            r.id === data.roomId
              ? { ...r, status: 'closed', ...(data.partnerName ? { name: data.partnerName } : {}) }
              : r
          ),
          currentRoom: s.currentRoom?.id === data.roomId
            ? { ...s.currentRoom, status: 'closed', ...(data.partnerName ? { name: data.partnerName } : {}) }
            : s.currentRoom,
          openWindows: (s.openWindows || []).map(w =>
            w.id === data.roomId
              ? { ...w, room: { ...w.room, status: 'closed', ...(data.partnerName ? { name: data.partnerName } : {}) } }
              : w
          ),
        }))
        // [P3 수정] rooms 재조회 → 주소록 connStatus 즉시 동기화 (B가 나감 → A 주소록 반영)
        roomAPI.list().then(fresh => { if (fresh) useStore.getState().setRooms(fresh) }).catch(() => {})
        break

      case 'room_closed':
        // member_left가 이미 처리한 경우 스킵 (단 내가 나간 경우만 처리)
        // [FIX] 창 자동닫힘 방지 — 방을 목록에서 제거하되 열린창은 closed 상태로 유지
        // 사용자가 직접 X 버튼으로 닫아야 함
        useStore.setState(s => ({
          rooms: (s.rooms || []).filter(r => r.id !== data.roomId),
          currentRoom: s.currentRoom?.id === data.roomId ? null : s.currentRoom,
          openWindows: (s.openWindows || []).map(w =>
            w.id === data.roomId ? { ...w, room: { ...w.room, status: 'closed' } } : w
          ),
        }))
        break

      case 'room_self_left':
        // [FIX 이슈1,2] 내가 나간 경우: 본인 화면에도 status=closed → 재요청 배너 즉시 표시
        useStore.setState(s => ({
          rooms: (s.rooms || []).map(r =>
            r.id === data.roomId ? { ...r, status: 'closed' } : r
          ),
          openWindows: (s.openWindows || []).map(w =>
            w.id === data.roomId ? { ...w, room: { ...w.room, status: 'closed' } } : w
          ),
          currentRoom: s.currentRoom?.id === data.roomId
            ? { ...s.currentRoom, status: 'closed' }
            : s.currentRoom,
        }))
        break

      case 'direct_request_cancelled': {
        // 요청자(A)가 수락 대기 중 취소 → 수신자(B) 처리
        const store = useStore.getState()
        // 1) [FIX] 창 자동닫힘 방지 — 방 목록에서만 제거, 열린창은 request_cancelled 상태로 유지
        useStore.setState(s => ({
          rooms: (s.rooms || []).filter(r => r.id !== data.roomId),
          openWindows: (s.openWindows || []).map(w =>
            w.id === data.roomId ? { ...w, room: { ...w.room, status: 'request_cancelled' } } : w
          ),
          // pendingDirectRequests에서도 제거
          pendingDirectRequests: (s.pendingDirectRequests || []).filter(
            r => r.requesterId !== data.requesterId
          ),
        }))
        // 2) inApp 알림 토스트도 제거
        if (store.removeNotif) store.removeNotif(data.requesterId)
        // 3) 인앱 알림 제거 (notifications 배열)
        useStore.setState(s => ({
          notifications: (s.notifications || []).filter(
            n => !(n.type === 'direct_request' && n.requesterId === data.requesterId)
          ),
        }))
        break
      }

      case 'request_cancelled_ack': {
        // [FIX] 요청자(A) 본인: 방 제거 대신 request_cancelled 상태로 유지
        // → 재요청 시 같은 방 재사용 가능 (방 중복 생성 방지)
        useStore.setState(s => ({
          rooms: (s.rooms || []).map(r =>
            r.id === data.roomId ? { ...r, status: 'request_cancelled', created_by: null } : r
          ),
          openWindows: (s.openWindows || []).map(w =>
            w.id === data.roomId
              ? { ...w, room: { ...w.room, status: 'request_cancelled', created_by: null } }
              : w
          ),
        }))
        break
      }

      // ── ③ 사용자 차단 플로우: 차단 당한 상대방(B)이 받는 이벤트 ──
      case 'message_blocked': {
        // [Fix Bug2] 정책 차단으로 메시지 전송 불가 — 발신자에게만 토스트 알림
        const { roomId, reason } = data
        useStore.getState().addInAppToast({
          title: '메시지 차단',
          body: reason || '접근 권한 변경으로 인해 메시지를 보낼 수 없습니다.',
          tag: `blocked-${roomId}`,
          kind: 'error',
        })
        break
      }
      case 'user_blocked': {
        // 해당 채팅방을 'blocked' 상태로 마킹 → InputBar 비활성화 트리거
        // [FIX 2026-06-24] 상대가 나를 차단해도 contactStatus 가 안 바뀌어
        //   채팅목록 뱃지/우측 패널이 실시간 동기화 안 되던 문제 → 방향 판정 후 patch.
        //   blockerId 가 내가 아니면 = 상대가 나를 차단(blocked_by_them),
        //   내가 차단한 본인 echo 면 = blocked_by_me.
        const myId = useStore.getState().user?.id
        useStore.setState(s => {
          const room = (s.rooms || []).find(r => r.id === data.roomId)
          const otherByThem = !!data.blockerId && data.blockerId !== myId
          const otherId = otherByThem
            ? data.blockerId
            : (room?.members?.find(id => id !== myId))
          const cs = otherByThem ? 'blocked_by_them' : 'blocked_by_me'
          return {
            rooms: (s.rooms || []).map(r =>
              r.id === data.roomId ? { ...r, status: 'blocked' } : r
            ),
            currentRoom: s.currentRoom?.id === data.roomId
              ? { ...s.currentRoom, status: 'blocked' }
              : s.currentRoom,
            users: otherId
              ? (s.users || []).map(u => u.id === otherId ? { ...u, contactStatus: cs } : u)
              : s.users,
          }
        })
        window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
        break
      }

      // ── ③ 차단 해제: 상대방(B) 입력창 다시 활성화 ──
      case 'user_unblocked': {
        // [FIX 2026-06-24] 해제도 동일 — contactStatus 복원 + 주소록 재동기화
        const myId = useStore.getState().user?.id
        useStore.setState(s => {
          const room = (s.rooms || []).find(r => r.id === data.roomId)
          const otherByThem = !!data.blockerId && data.blockerId !== myId
          const otherId = otherByThem
            ? data.blockerId
            : (room?.members?.find(id => id !== myId))
          return {
            rooms: (s.rooms || []).map(r =>
              r.id === data.roomId ? { ...r, status: undefined } : r
            ),
            currentRoom: s.currentRoom?.id === data.roomId
              ? { ...s.currentRoom, status: undefined }
              : s.currentRoom,
            users: otherId
              ? (s.users || []).map(u => u.id === otherId ? { ...u, contactStatus: 'accepted' } : u)
              : s.users,
          }
        })
        // 이중차단 등 엣지 케이스는 서버 기준으로 재동기화
        window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
        break
      }

      // 주소록 갱신 (차단/해제/삭제 후 서버에서 발송)
      case 'contacts_refresh':
        window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
        break

      // [신규] 1:1 → 그룹방 전환 이벤트
      case 'room_type_changed': {
        useStore.setState(s => ({
          rooms: (s.rooms||[]).map(r =>
            r.id === data.roomId ? {
              ...r, type: data.newType,
              autoConverted: data.autoConverted === true || r.autoConverted,
              ...(data.newName ? { name: data.newName } : {}),
              ...(data.newHostId ? { created_by: data.newHostId, ownerId: data.newHostId } : {}),
            } : r
          ),
          openWindows: (s.openWindows||[]).map(w =>
            w.id === data.roomId
              ? { ...w, room: { ...w.room, type: data.newType,
                  ...(data.newName ? { name: data.newName } : {}),
                  ...(data.newHostId ? { created_by: data.newHostId, ownerId: data.newHostId } : {}),
                }}
              : w
          ),
          currentRoom: s.currentRoom?.id === data.roomId
            ? { ...s.currentRoom, type: data.newType,
                ...(data.newName ? { name: data.newName } : {}),
                ...(data.newHostId ? { created_by: data.newHostId, ownerId: data.newHostId } : {}),
              }
            : s.currentRoom,
        }))
        // [신규] CFW pendingInviteCount 갱신 트리거
        window.dispatchEvent(new CustomEvent('_wsBus', { detail: { type: 'room_type_changed', roomId: data.roomId, newType: data.newType, newName: data.newName } }))
        break
      }

      case 'partner_joined': {
        // 파트너가 가입만 완료한 상태 — 방 없음, 주소록 동기화 + 토스트만
        const myId = useStore.getState().user?.id
        if (data.userId === myId) break
        window.dispatchEvent(new CustomEvent('_wsBus', { detail: { type: 'partner_joined', userId: data.userId } }))
        window.dispatchEvent(new CustomEvent('_partnerJoined', { detail: { userId: data.userId } }))
        // 인앱 토스트 — "N님이 파트너로 가입했습니다"
        useStore.getState().addInAppToast({
          kind:  'partner_joined',
          title: `${data.username || '파트너'}님이 가입했습니다`,
          body:  `${data.email || ''}${data.isPartnerAccount ? ' · 파트너 계정' : ''}`,
          tag:   `partner-joined-${data.userId}`,
          userId: data.userId,
          username: data.username,
        })
        if (push) {
          notify({
            title: `${data.username || '파트너'}님이 가입했습니다`,
            body:  '주소록에서 대화를 시작할 수 있습니다.',
            tag:   `partner-joined-${data.userId}`,
            skipInApp: true,
          })
        }
        break
      }

      case 'member_joined': {
        const myId = useStore.getState().user?.id
        if (data.members) updateRoomMembers(data.roomId, data.members)
        if (data.userInfo) mergeUsers([data.userInfo])

        // [v3 2026-04-28] 새 방 (1회성/파트너 가입으로 생성된 direct 방) 자동 추가
        //   isNewRoom=true 이고 rooms 에 없으면 추가 + 자동으로 창 오픈
        if (data.isNewRoom && data.roomInfo) {
          const existingRoom = (useStore.getState().rooms || []).find(r => r.id === data.roomId)
          if (!existingRoom) {
            const newRoom = {
              ...data.roomInfo,
              members: data.members || data.roomInfo.members,
            }
            useStore.setState(s => ({
              rooms: [...(s.rooms || []), newRoom],
            }))
            wsLog.log('[WS] member_joined: 새 방 자동 추가', data.roomId)
          }
        }

        useStore.setState(s => ({
          rooms: (s.rooms||[]).map(r =>
            r.id === data.roomId
              // [간소화] pending 상태도 함께 클리어 — 파트너 join 시 수락 단계 스킵
              ? { ...r, _invitePending: false, status: undefined, requesterName: undefined, created_by: null }
              : r
          ),
          openWindows: (s.openWindows||[]).map(w =>
            w.id === data.roomId
              ? { ...w, room: { ...w.room, _invitePending: false, status: undefined, _isPending: false } }
              : w
          ),
          currentRoom: s.currentRoom?.id === data.roomId
            ? { ...s.currentRoom, status: undefined, _isPending: false }
            : s.currentRoom,
        }))
        setGroupSettingsBadge(data.roomId, true)
        // [신규] CFW pendingInviteCount 갱신 트리거
        window.dispatchEvent(new CustomEvent('_wsBus', { detail: { type: 'member_joined', roomId: data.roomId } }))
        // 파트너 신규 가입 시 주소록 동기화 트리거
        if (data.isNewPartner) {
          window.dispatchEvent(new CustomEvent('_partnerJoined', { detail: { userId: data.userId } }))
        }

        // 내가 기존 멤버 && 다른 사람이 참여 → 인앱 토스트 + OS 알림
        if (data.userId && data.userId !== myId) {
          // 방 프로필명 우선 (displayName), 없으면 username
          const joinedName = data.userInfo?.displayName || data.displayName || data.username || data.userInfo?.username || '(알 수 없음)'
          const s = useStore.getState()
          const room = (s.rooms||[]).find(r => r.id === data.roomId)
          const roomName = room?.name || '채팅방'
          // [FIX] 통화 관련 상황에서 member_joined 토스트 완전 억제
          // - 통화 진행 중 / 수신 대기 / 발신 중 / call 토스트 존재 / 최근 5초내 call_invite 수신
          const _vp = s.videoParticipants?.[data.roomId]
          const isCallActive = s.activeCallRoomId === data.roomId
            || !!(s.videoCallTypes?.[data.roomId]?._ringing)
            || !!(room?._callPending)
            || (_vp === -1)  // 발신 대기 중
            || (s.inAppToasts||[]).some(t => t.roomId === data.roomId && t.kind === 'call')
            || (window._lastCallInviteTs?.[data.roomId] && Date.now() - window._lastCallInviteTs[data.roomId] < 8000)
          // [FIX3] call 토스트 존재 시 member_joined 완전 차단 (kind:'call' 우선)
          const hasCallToast = (s.inAppToasts||[]).some(t => t.kind === 'call' && t.roomId === data.roomId)
          // [FIX 2026-05-25] 멤버 추가는 시스템 메시지로만 표시 — 토스트 억제
          // 통화 중에도 억제 (시스템 메시지 채팅창에서 확인)
          // [FIX] 통화 관련 상황에서 OS 알림도 억제
          if (push && !isCallActive) {
            notify({
              title: `${joinedName}님이 ${roomName}에 참여했습니다`,
              body:  '채팅방 멤버가 늘었습니다.',
              tag:   `joined-${data.roomId}`,
              skipInApp: true,
            })
          }
        }

        // [FIX] 내가 새로 추가된 경우만 창 오픈
        // data.userId === myId 로 한정 (members.includes 제거 — 기존 멤버들도 트리거됨)
        if (data.userId === myId) {
          const s = useStore.getState()
          const existingRoom = (s.rooms || []).find(r => r.id === data.roomId)

          // [FIX 2026-05-25] room_added에서 이미 처리 — 토스트 중복 방지
          // 자동 창 오픈 없음 — 사용자가 직접 클릭하여 입장
        }
        break
      }

      // [fix 2026-06-17] 방 멤버 목록 갱신 전용 (그룹 초대 시 전체 멤버에게) — 토스트 없음
      case 'room_members_updated': {
        if (data.members) updateRoomMembers(data.roomId, data.members)
        if (Array.isArray(data.userInfos) && data.userInfos.length) mergeUsers(data.userInfos)
        // 멤버 패널/배지 재조회 트리거 (member_joined 와 동일 버스 사용)
        window.dispatchEvent(new CustomEvent('_wsBus', { detail: { type: 'member_joined', roomId: data.roomId } }))
        break
      }

      case 'video_signal': {
        // call_invite 전역 처리 — 대화창 닫힌 경우도 InviteBanner 표시
        if (data.event === 'call_invite') {
          const myId = useStore.getState().user?.id
          if (!data.from || data.from === myId) break
          console.log('[📞 call_invite 수신]', { roomId: data.roomId, from: data.from, callType: data.callType })

          // [CHANGE 2026-06-29] '항상 배너' 정책 — 통화/강의 초대는 어떤 이유로든 배너를 띄운다.
          //   기존 5초 dedupe 는 재초대까지 막아 '배너 안 뜸'을 유발 → 진짜 중복 패킷만 거르도록
          //   1초로 단축. (동일 invite 가 WS 중계로 2~3개 겹쳐 오는 순간만 방지)
          window._lastCallInviteDedupe = window._lastCallInviteDedupe || {}
          const dedupeKey = `${data.roomId}_${data.from}`
          const lastTs = window._lastCallInviteDedupe[dedupeKey]
          if (lastTs && (Date.now() - lastTs) < 1000) {
            console.log('[📞 call_invite 중복(1s) 무시]', { dedupeKey, ageMs: Date.now() - lastTs })
            break
          }
          window._lastCallInviteDedupe[dedupeKey] = Date.now()

          // [FIX] call_invite 타임스탬프 기록 → member_joined 타이밍 억제
          window._lastCallInviteTs = window._lastCallInviteTs || {}
          window._lastCallInviteTs[data.roomId] = Date.now()
          const state  = useStore.getState()
          const roomId = data.roomId
          const room   = (state.rooms || []).find(r => r.id === roomId)

          // [카카오톡 방식] 채팅창 자동오픈 없음 — rooms에 _callPending 마킹 → ChatPanel 목록 카드로 표시
          // [FIX] room이 없어도 _callPending 세팅 시도 (rooms 로딩 지연 대비)
          console.log('[📞 _callPending 세팅 시도]', { roomId, roomFound: !!room, roomsCount: state.rooms?.length })
          useStore.setState(s => {
            const exists = (s.rooms||[]).some(r => r.id === roomId)
            if (!exists) {
              console.log('[📞 _callPending 세팅 실패 - room 없음]', { roomId })
              return {}
            }
            return {
              rooms: (s.rooms || []).map(r => r.id === roomId
                ? { ...r, _callPending: {
                    callType: data.callType || 'voice',
                    senderName: data.fromName || '상대방',
                    senderId: data.from,
                    // [FIX 2026-05-08 v5] 강의 초대 — 마이크 정책 / 메시지 포함
                    micPolicy: data.micPolicy || 'user_choice',
                    inviteMessage: data.message || '',
                    targetUserId: data.targetUserId || null,
                    _ts: Date.now(),
                  }}
                : r
              )
            }
          })

          console.log('[📞 _callPending 세팅]', { roomId, roomFound: !!room })
          // 세팅 후 100ms 뒤 실제 반영 여부 확인
          setTimeout(() => {
            const r = useStore.getState().rooms?.find(r => r.id === roomId)
            console.log('[📞 _callPending 세팅 후 확인]', { roomId, _callPending: r?._callPending })
          }, 100)
          // [FIX] _ringing 상태: videoCallTypes에도 마킹 (사이드바 배지용)
          useStore.setState(s => ({
            videoParticipants: { ...(s.videoParticipants||{}), [roomId]: -1 },
            videoCallTypes:    { ...(s.videoCallTypes||{}),    [roomId]: { _ringing: 'ringing' } },
          }))

          // notify() — 토스트(포그라운드)와 OS재알림(백그라운드) 분리 처리
          const _callType = data.callType || 'voice'
          const _caller   = data.fromName || '상대방'
          // [FIX 2026-06-16 B] 그룹 통화는 1:1 "통화요청"(9초 카운트다운 배너) 대신 방이름 안내 1회 →
          //   그룹영상창 오픈 시 멤버에게 1:1 음성통화 요청처럼 뜨던 알림 제거
          const _isGroupInvite = data.isGroup === true || data.isGroup === 'true' || room?.type === 'group'
          const _roomNm  = data.roomName || room?.name || '단체방'
          const _body     = _callType === 'voice'   ? '📞 음성통화를 요청했습니다'
            : _callType === 'lecture' ? '📺 강의에 초대했습니다'
            : '📹 영상통화를 요청했습니다'

          // OS 알림 — 백그라운드일 때만
          const _isInactive = document.hidden || !document.hasFocus?.()
          if (_isInactive) {
            if (_isGroupInvite) {
              _sendCallNotification({
                title:  _roomNm,
                body:   _callType === 'lecture' ? '📺 강의가 시작되었습니다' : '📞 그룹 통화가 시작되었습니다',
                tag:    `call-${roomId}`,
                url:    `${location.origin}/talk/chat?callRoom=${roomId}`,
                silent: false,
              })
            } else {
              startCallRenotify({
                roomId,
                title: _caller,
                body:  _body,
                url:   `${location.origin}/talk/chat?callRoom=${roomId}`,
              })
            }
          }

          // pendingInvite → CFW ringtone 시작용 (channelId 포함)
          useStore.setState({
            pendingInvite: {
              roomId,
              senderId:   data.from,
              senderName: data.fromName || '상대방',
              callType:   _callType,
              channelId:  data.channelId || null,
              // [CHANGE 2026-06-16] 그룹통화 초대 — 배너에 그룹방명/그룹초대 표시용
              isGroup:    data.isGroup ?? (room?.type === 'group'),
              roomName:   data.roomName || room?.name || '',
              // [FIX 2026-05-08 v5] 강의 초대 — 마이크 정책 / 메시지 / 대상자
              micPolicy:     data.micPolicy || null,
              inviteMessage: data.message || '',
              targetUserId:  data.targetUserId || null,
              _ts: Date.now(),
            }
          })

          // [BUG3] WS 레벨 30초 타이머 — CFW 없을 때도 no_answer 자동 처리
          _startWsCallTimer(roomId, _callType, data.from)

          // [FIX 2026-06-18] 통화 수신은 안읽음 카운트를 올리지 않는다.
          //   (통화중 표시는 목록의 초록 깜박임/통화중 문구로 대체 — 카운트 미발생)
        }

        // 통화 종료 신호 수신 시 재알림 중단 + OS 알림 제거 + _callPending 제거
        if (['call_reject', 'no_answer', 'invite_cancelled'].includes(data.event)) {
          const roomId = data.roomId
          const _myId = useStore.getState().user?.id
          console.log('[📞 통화종료 시그널 수신]', { event: data.event, roomId, callerId: data.callerId, from: data.from, myId: _myId })
          // [FIX] 내가 보낸 신호가 다시 돌아오는 경우 무시 (수신자가 보낸 call_reject를 수신자 본인이 받는 경우)
          if (data.from && data.from === _myId) {
            console.log('[📞 통화종료 시그널 무시 - 본인 발신]', data.event)
            break
          }
          if (roomId) {
            stopCallRenotify(roomId)
            // WS 레벨 no_answer 타이머 정리
            if (_wsCallTimers[roomId]) {
              clearTimeout(_wsCallTimers[roomId])
              delete _wsCallTimers[roomId]
            }
            // [FIX 2026-05-08 v6] 종료된 알림 endedInvites 에 보존
            //   수신자측 — 이 알림이 도착했다는 사실은 남기고 disable 처리
            //   _callPending 또는 pendingInvite 에서 정보 추출
            try {
              const state = useStore.getState()
              const room = (state.rooms || []).find(r => r.id === roomId)
              const cp = room?._callPending
              const pi = state.pendingInvite?.roomId === roomId ? state.pendingInvite : null
              const src = cp || pi
              if (src) {
                const reason = data.event === 'no_answer' ? 'no_answer'
                             : data.event === 'invite_cancelled' ? 'sender_cancelled'
                             : 'rejected'
                state.addEndedInvite?.({
                  kind: src.callType === 'lecture' ? 'lecture'
                      : src.callType === 'video'   ? 'video'
                      : 'voice',
                  callType: src.callType,
                  senderId: src.senderId,
                  senderName: src.senderName,
                  message: src.inviteMessage,
                  micPolicy: src.micPolicy,
                  roomId,
                  endReason: reason,
                })
              }
            } catch (e) { console.warn('[endedInvite 추가 실패]', e) }
            // rooms에서 _callPending 제거
            console.log('[📞 call_reject/no_answer 시그널 → _callPending null]', { event: data.event, roomId })
            console.log('%c[🔴_callPending CLEAR (reject/no_answer)]', 'color:#ef4444;font-weight:bold', {
              roomId, event: data.event,
              pendingChannelId: (useStore.getState().rooms||[]).find(r=>r.id===roomId)?._callPending?.channelId || null,
            })
            useStore.setState(s => ({
              rooms: (s.rooms || []).map(r => r.id === roomId
                ? { ...r, _callPending: null }
                : r
              ),
              videoParticipants: { ...(s.videoParticipants||{}), [roomId]: 0 },
              videoCallTypes:    { ...(s.videoCallTypes||{}),    [roomId]: {} },
              pendingInvite: s.pendingInvite?.roomId === roomId ? null : s.pendingInvite,
            }))
            // [BUG2] CFW ringtone.stop() 트리거 — useWebSocket은 ringtone에 직접 접근 불가
            window.dispatchEvent(new CustomEvent('at:callCleanup', { detail: { roomId } }))
            try {
              navigator.serviceWorker?.ready.then(sw =>
                sw.getNotifications({ tag: `call-${roomId}` })
                  .then(ns => ns.forEach(n => n.close()))
              ).catch(() => {})
            } catch {}
          }
        }
        break
      }

      case 'host_changed':
        useStore.setState(s => ({
          rooms: (s.rooms || []).map(r =>
            r.id === data.roomId ? { ...r, created_by: data.newHostId } : r
          ),
          currentRoom: s.currentRoom?.id === data.roomId
            ? { ...s.currentRoom, created_by: data.newHostId }
            : s.currentRoom,
        }))
        break

      // [v3.2 PATCH 2026-04-28] 메시지 이모지 반응 — 추가
      case 'message_reaction_added': {
        try {
          // messages 배열의 해당 메시지에 reactions 갱신
          useStore.setState(s => ({
            rooms: (s.rooms || []).map(r => {
              if (r.id !== data.roomId) return r
              const messages = (r.messages || []).map(m => {
                if (m.id !== data.messageId) return m
                const reactions = m.reactions || {}
                const list = reactions[data.emoji] || []
                if (!list.some(u => u.id === data.userId)) {
                  reactions[data.emoji] = [...list, { id: data.userId }]
                }
                return { ...m, reactions: { ...reactions } }
              })
              return { ...r, messages }
            }),
          }))
          // 채팅창 컴포넌트 갱신 이벤트
          window.dispatchEvent(new CustomEvent('at:reactionUpdate', {
            detail: { messageId: data.messageId, roomId: data.roomId, emoji: data.emoji, userId: data.userId, action: 'add' }
          }))
        } catch (e) {
          console.error('[reaction_added] error:', e)
        }
        break
      }

      case 'message_reaction_removed': {
        try {
          useStore.setState(s => ({
            rooms: (s.rooms || []).map(r => {
              if (r.id !== data.roomId) return r
              const messages = (r.messages || []).map(m => {
                if (m.id !== data.messageId) return m
                const reactions = { ...(m.reactions || {}) }
                if (reactions[data.emoji]) {
                  reactions[data.emoji] = reactions[data.emoji].filter(u => u.id !== data.userId)
                  if (reactions[data.emoji].length === 0) delete reactions[data.emoji]
                }
                return { ...m, reactions }
              })
              return { ...r, messages }
            }),
          }))
          window.dispatchEvent(new CustomEvent('at:reactionUpdate', {
            detail: { messageId: data.messageId, roomId: data.roomId, emoji: data.emoji, userId: data.userId, action: 'remove' }
          }))
        } catch (e) {
          console.error('[reaction_removed] error:', e)
        }
        break
      }

      // [v2 PATCH 2026-04-27] 공지사항 발행 — 더보기 배지 + 토스트 + OS 알림
      case 'notice_published': {
        try {
          // 1) 안 읽은 카운트 +1 (Sidebar 의 더보기 배지)
          useStore.setState(s => ({
            unreadNoticeCount: (s.unreadNoticeCount || 0) + 1,
          }))

          // 2) 인앱 토스트
          useStore.getState().addInAppToast?.({
            title: '새 공지사항이 등록되었습니다',
            body:  data.notice?.title || '',
            tag:   'notice',
            kind:  'info',
          })

          // 3) OS 알림 (브라우저 Notification API)
          //    권한이 'granted' 일 때만 — 그 외는 인앱 토스트로 충분
          if (typeof window !== 'undefined' &&
              'Notification' in window &&
              Notification.permission === 'granted') {
            try {
              const n = new Notification('새 공지사항', {
                body: data.notice?.title || '공지사항이 등록되었습니다',
                tag:  `notice-${data.notice?.id || 'x'}`,
                icon: '/talk/menu_logo.png',
              })
              // 클릭 시 더보기 → 공지사항 모달 열기 (이벤트 발사)
              n.onclick = () => {
                window.focus()
                window.dispatchEvent(new CustomEvent('open-notice-modal'))
                n.close()
              }
            } catch (_) {}
          }

          // 4) Capacitor 네이티브 알림 (앱)
          if (typeof window !== 'undefined' && window.Capacitor?.Plugins?.LocalNotifications) {
            try {
              window.Capacitor.Plugins.LocalNotifications.schedule({
                notifications: [{
                  // [v2 FIX] notice.id 가 UUID 이므로 hash 로 정수화
                  id: (function(s) {
                    if (!s) return 9000
                    let h = 0
                    for (let i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) & 0x7fffffff
                    return 9000 + (h % 90000)
                  })(String(data.notice?.id || '')),
                  title: '새 공지사항',
                  body:  data.notice?.title || '공지사항이 등록되었습니다',
                  schedule: { at: new Date(Date.now() + 200) },
                }]
              })
            } catch (_) {}
          }
        } catch (e) {
          console.error('[notice_published] error:', e)
        }
        break
      }

      // ── [v3 2026-05-07] contact-requests 실시간 알림 (5c) ──────────
      // [v3 2026-05-07 5e] user_notifications 통합 — 알림 배지 카운트
      case 'user_notification': {
        try {
          const notif = data.notification
          if (notif?.id) {
            useStore.getState().addUserNotification?.(notif)
          }
        } catch (e) { console.error('[user_notification] error:', e) }
        break
      }

      // 1) 받는 측: 새 초대 도착
      case 'contact:request:incoming': {
        try {
          // [카카오톡 방식] 수신 즉시 자동 수락 — 테넌트 무관
          const crid = data.contactRequestId || data.requestId || data.contact_request_id
          if (crid) {
            http.post(`/contact-requests/${crid}/accept`, {}).then(() => {
              window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
              useStore.getState().addInAppToast?.({
                title: '새 친구',
                body:  `${data.fromUserName || '상대방'}님이 친구로 추가되었습니다`,
                tag:   `contact-added-${data.fromUserId}`,
                kind:  'info',
              })
            }).catch(() => {
              window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
            })
          } else {
            window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
          }
          if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
            try {
              const _nf = new Notification('새 친구', {
                body: `${data.fromUserName || ''}님이 친구로 추가되었습니다`,
                tag:  `contact-added-${data.fromUserId}`,
                icon: '/talk/menu_logo.png',
              })
              _nf.onclick = () => { window.focus(); window.dispatchEvent(new CustomEvent('at:contactsTab', { detail: { tab: 'contacts' } })); _nf.close() }
            } catch (_) {}
          }
        } catch (e) { console.error('[contact:request:incoming] error:', e) }
        break
      }

      // 2) 보낸 측: 상대가 수락 (양쪽 모두 실행됨 — 다른 디바이스 동기화 포함)
      case 'contact:request:accepted': {
        try {
          // 개별 사용자 NEW 뱃지 트리거
          if (data.targetUserId || data.userId) {
            window.dispatchEvent(new CustomEvent('_contactAccepted', {
              detail: { userId: data.targetUserId || data.userId }
            }))
          }
          // 상대 이름이 있으면 보낸 측 알림 (counterpartUserName 있는 경우 = 받은 사람이 수락한 것)
          if (data.counterpartUserName) {
            useStore.getState().addInAppToast?.({
              title: '초대 수락됨',
              body:  `${data.counterpartUserName}님이 초대를 수락했습니다`,
              tag:   `contact-accepted-${data.counterpartUserId}`,
              kind:  'success',
            })
          }
          // 양쪽 모두 주소록 갱신
          window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
          // [v3 2026-05-07] 사이드바 주소록 메뉴 배지 +1
          window.dispatchEvent(new CustomEvent('at:contact:accepted'))
        } catch (e) { console.error('[contact:request:accepted] error:', e) }
        break
      }

      // 3) 보낸 측: 상대가 거절
      case 'contact:request:rejected': {
        try {
          if (data.counterpartUserName) {
            useStore.getState().addInAppToast?.({
              title: '초대 거절됨',
              body:  `${data.counterpartUserName}님이 초대를 거절했습니다`,
              tag:   `contact-rejected-${data.counterpartUserId}`,
              kind:  'info',
            })
          }
          window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
          // [v3 2026-05-07] 사이드바 주소록 메뉴 배지 +1
          window.dispatchEvent(new CustomEvent('at:contact:rejected'))
        } catch (e) { console.error('[contact:request:rejected] error:', e) }
        break
      }

      // 4) 받은 측: 보낸 측이 취소 (받은 알림 사라짐, 토스트는 안 띄움 — 조용히 갱신)
      case 'contact:request:cancelled': {
        try {
          window.dispatchEvent(new CustomEvent('at:contacts:refresh'))
        } catch (e) { console.error('[contact:request:cancelled] error:', e) }
        break
      }
    }
  }

  // ── WS 연결 관리 — 각 탭이 독립 연결 (Leader Election 불필요) ─────
  useEffect(() => {
    if (!token) return

    const connect = () => {
      // Capacitor 앱: 절대 URL 사용 (window.location.host = localhost 이므로)
      // 웹: 상대 경로 사용
      // [FIX 2026-04-26] '/ws' → '/talk/ws'
      //   nginx 가 /ws 를 /talk/ws 로 301 리다이렉트하는데
      //   WebSocket 은 리다이렉트 따라가지 못해 connection 실패 → 무한 재시도
      const wsUrl = isCapacitorApp
        ? `wss://talk.k-fs.co.kr:50443/talk/ws`
        : (() => {
            const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
            return `${proto}://${window.location.host}/talk/ws`
          })()
      const ws = new WebSocket(wsUrl)
      wsRef.current = ws
      window.__atWS = ws  // NotePanel 배지 동기화용 전역 노출

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', token, deviceId: getDeviceId() }))
        // [2026-06-12] 백그라운드에서 재연결된 경우 현재 상태 동기화 (online 으로 잘못 표시 방지)
        if (document.hidden || document.visibilityState === 'hidden') {
          try { ws.send(JSON.stringify({ type: 'set_status', status: 'background' })) } catch {}
        }
        setWs(ws)
        // [FIX 2026-09-13] reconnectAttempts 초기화와 pending 조회를 auth_ok 로 옮겼다.
        //   소켓 open 은 '연결됨' 일 뿐 '인증됨' 이 아니다.
        // 서버 상태 브로드캐스트
        window.dispatchEvent(new CustomEvent('at:ws:status', { detail: { status: 'connected' } }))

      }

      ws.onmessage = (e) => {
        const data = JSON.parse(e.data)
        handleServerMessage(data)
        // [REFACTOR] bc.postMessage(WS_MESSAGE) 제거
        // 각 탭이 독립 WS 연결이므로 relay 불필요
      }

      ws.onclose = () => {
        setWs(null)
        wsRef.current = null
        // [NEW 2026-09-13] 서버가 인증을 거부했다면 재연결하지 않는다.
        if (authRejected.current) {
          window.dispatchEvent(new CustomEvent('at:ws:status', { detail: { status: 'rejected' } }))
          return
        }
        // 서버 상태 브로드캐스트
        window.dispatchEvent(new CustomEvent('at:ws:status', { detail: { status: 'reconnecting' } }))
        //   기존: setTimeout(connect, 0) — 즉시 재시도 → DNS 실패/네트워크 장애 시
        //         콘솔 폭주 + CPU/배터리 부담 (스크린샷의 ERR_NAME_NOT_RESOLVED 17줄 연속)
        //   변경: 1s → 2s → 4s → 8s → ... → 최대 30s
        const n = reconnectAttempts.current++
        const delay = Math.min(1000 * Math.pow(2, n), 30000)
        reconnectTimer.current = setTimeout(connect, delay)
      }

      ws.onerror = () => ws.close()
    }

    // 탭 포커스 시 연결 끊긴 경우 즉시 재연결 (백오프 무시 — 사용자 액션이므로)
    const onFocus = () => {
      if (authRejected.current) return   // [NEW 2026-09-13]
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
        clearTimeout(reconnectTimer.current)
        reconnectAttempts.current = 0  // 사용자 포커스 = 즉시 재시도 의도
        connect()
      }
    }

    window.addEventListener('focus', onFocus)
    connect()

    return () => {
      clearTimeout(reconnectTimer.current)
      window.removeEventListener('focus', onFocus)
      wsRef.current?.close()
    }
  }, [token])

  // [FIX 2026-05-10] SW postMessage 수신 → callRoom 파라미터 파싱 → at:room:openById
  //   sw.js notificationclick 에서 navigate 대신 postMessage 로 전달
  //   기존 navigate() 방식은 React 상태 초기화 → 거절/수락 알림창 소멸 버그
  useEffect(() => {
    if (!navigator.serviceWorker) return
    const handler = (event) => {
      if (event.data?.type !== 'SW_NOTIF_CLICK') return
      try {
        const params = new URL(event.data.url || '', location.origin).searchParams
        const callRoom = params.get('callRoom')
        if (callRoom) {
          console.log('[SW_NOTIF_CLICK] callRoom 감지 →', callRoom)
          window.dispatchEvent(new CustomEvent('at:room:openById', { detail: { roomId: callRoom } }))
        }
      } catch {}
    }
    navigator.serviceWorker.addEventListener('message', handler)
    return () => navigator.serviceWorker.removeEventListener('message', handler)
  }, [])
}