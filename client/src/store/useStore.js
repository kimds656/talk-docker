import { storeLog } from '../utils/debug'
// 경로: client/src/store/useStore.js
// [REFACTOR] talk_ws BroadcastChannel 의존 제거
//
// 변경 내용:
//   MESSAGE_NOTIFY BC 케이스 제거 (talk_ws BC 삭제로 더 이상 발송되지 않음)
//   MESSAGE BC 케이스 제거 (동일 이유)
//   addMessage: suppressBroadcast 파라미터 불필요 — broadcast('MESSAGE_NOTIFY') 제거
//   각 탭이 독립 WS에서 직접 handleServerMessage → addMessage 실행하므로 BC relay 불필요
//
// 유지되는 talk_sync BC 케이스: AUTH_SET / LOGOUT / CLEAR_UNREAD / ROOM_CREATED / ONLINE_USERS
// [유지] inAppToasts 포그라운드 알림
// [유지] setTyping Map<roomId, Map<userId, name>> 2중 구조

import { create } from 'zustand'

// [NEW 2026-06-24] 개인 별칭(카톡식 rename) 적용 헬퍼
//   users 객체에 .alias 필드를 스탬프한다. 별칭 없으면 이전 alias 를 제거한 새 객체,
//   변화가 없으면 동일 참조를 반환(불필요한 리렌더 방지). displayName 유틸이 .alias 우선.
const _applyAlias = (u, aliases) => {
  if (!u) return u
  const a = aliases?.[String(u.id)]
  if (a) return u.alias === a ? u : { ...u, alias: a }
  return u.alias ? { ...u, alias: undefined } : u
}

// ── BroadcastChannel: 탭 간 실시간 동기화 ──────────────
const bc = typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel('talk_sync')
  : null

function broadcast(type, payload) {
  try { bc?.postMessage({ type, payload }) } catch (_) {}
}

// [FIX 2026-06-10] 로컬에 없는 방으로 메시지 수신 시 방 자동 생성 — 중복 fetch 방지 가드
const _roomFetchInFlight = new Set()

// ── localStorage 보호 인터셉트 ──────────────────────────────────────────────
// 문제: Chrome "비밀번호 확인" 클릭 또는 DevTools에서 localStorage.clear() 호출 시
//       at_token이 삭제 → 라우터 가드가 토큰 없음 감지 → /login 리다이렉트
//
// window.storage 이벤트는 같은 탭에서 호출한 clear()에는 발생하지 않으므로
// localStorage.clear() / removeItem() 자체를 override해 auth 키를 보존
if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  const _origClear  = localStorage.clear.bind(localStorage)
  const _origRemove = localStorage.removeItem.bind(localStorage)
  const AUTH_KEYS   = ['at_token', 'at_user', 'at_settings', 'at_notif_history']

  // clear() — auth 키 백업 후 복원
  localStorage.clear = function (...args) {
    const backup = {}
    AUTH_KEYS.forEach(k => {
      const v = localStorage.getItem(k)
      if (v !== null) backup[k] = v
    })
    _origClear.apply(localStorage, args)
    Object.entries(backup).forEach(([k, v]) => {
      try { localStorage.setItem(k, v) } catch (_) {}
    })
  }

  // removeItem() — window._atLogoutFlag 없이 auth 키 삭제 차단
  // 앱 내부 logout()만 플래그 세팅 후 호출
  localStorage.removeItem = function (key, ...args) {
    if (AUTH_KEYS.includes(key) && !window._atLogoutFlag) return
    _origRemove.apply(localStorage, [key, ...args])
  }

  // 다른 탭에서의 localStorage 변경 감지 (크로스탭 방어)
  // [FIX 2026-04-30 v28] 로그아웃 race condition 가드
  //   증상: logout() 도중 storage 이벤트가 발생하면 store 의 살아있는 token 으로 localStorage 복원
  //         → 로그아웃이 풀리는 경우 발생
  //   가드 1) _atLogoutFlag ON 이면 복원 시도 자체를 차단
  //   가드 2) store 의 token+user 둘 다 살아있을 때만 복원 (반쯤 정리된 상태 방어)
  window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key !== 'at_token') return
    if (window._atLogoutFlag) return  // 로그아웃 진행 중 차단

    // [FIX 2026-06-07] 다른 탭/SSO 에서 '새 토큰'으로 로그인한 경우 → 그 계정으로 전환
    //   e.newValue 가 비어있지 않은(=삭제가 아닌) 새 토큰이고, 이 탭의 store 토큰과 다르면
    //   이 탭도 새 계정으로 따라간다. (SSO 런처가 store 없이 localStorage 만 갱신하는 케이스 포함)
    //   → 새로고침으로 새 계정 재부팅 (WS 등 세션 상태도 새 사용자로 깨끗이 재초기화)
    //   ※ 같은 값으로 setItem 하면 storage 이벤트가 안 나므로 reload 루프 없음
    if (e.key === 'at_token' && e.newValue && e.newValue !== useStore?.getState?.()?.token) {
      window.location.reload()
      return
    }

    // [기존 방어] localStorage.clear() / at_token 삭제(비밀번호 확인·DevTools) 시
    //   살아있는 세션 보호 — store 에 token+user 가 둘 다 있을 때만 복원
    const s = useStore?.getState?.()
    if (s?.token && s?.user) {        // token 만 있고 user 가 없는 반쯤 정리된 상태 차단
      try {
        localStorage.setItem('at_token', s.token)
        if (s.user) localStorage.setItem('at_user', JSON.stringify(s.user))
      } catch (_) {}
    }
  })
}

const useStore = create((set, get) => {

  // ── BroadcastChannel 수신 처리 ───────────────────────
  if (bc) {
    bc.onmessage = ({ data }) => {
      const { type, payload } = data
      switch (type) {

        case 'AUTH_SET':
          set({ token: payload.token, user: payload.user })
          break

        case 'LOGOUT':
          get().ws?.close()
          set({
            token: null, user: null, ws: null,
            rooms: [], currentRoom: null,
            noteUnread: 0,
            users: [], tenants: [], onlineUsers: new Set(),
            unread: new Map(),
            videoParticipants: {},
          })
          break

        // [REFACTOR] MESSAGE_NOTIFY / MESSAGE BC 케이스 제거
        // 각 탭이 독립 WS에서 직접 메시지를 수신하므로 BC relay 불필요
        // unread는 각 탭의 addMessage에서 독립적으로 처리됨

        case 'CLEAR_UNREAD': {
          // [FIX U-BC] recentlyCleared도 함께 갱신
          // 기존: unread만 삭제, recentlyCleared 미갱신
          // → 다른 탭이 onopen 후 /unread-counts 조회 시 skip 조건 미적용 → stale 카운트 재적용
          const unread = new Map(get().unread)
          unread.delete(payload.roomId)
          const rc2 = new Map(get().recentlyCleared || new Map())
          rc2.set(payload.roomId, Date.now())
          set({ unread, recentlyCleared: rc2 })
          break
        }

        case 'ROOM_CREATED': {
          const s = get()
          if (!(s.rooms||[]).find(r => r.id === payload.id)) {
            set({ rooms: [...(s.rooms||[]), payload] })
          }
          break
        }

        case 'ONLINE_USERS':
          set({ onlineUsers: new Set(payload) })
          break
      }
    }
  }

  return {
    // ── Auth — 쿠키 우선, localStorage 폴백 ─────────────
    // [FIX] httpOnly 쿠키는 JS에서 읽을 수 없으므로 token은 JSON 응답에서 수신
    // localStorage는 쿠키 미지원 환경(시크릿모드 일부)을 위한 폴백으로만 사용
    // [FIX] sessionStorage 폴백 — localStorage.clear() 후에도 at_token_s에서 복원
    token: localStorage.getItem('at_token')
        || sessionStorage.getItem('at_token_s')
        || null,
    // [SYNC FIX] sessionStorage fallback — localStorage.clear() 후에도 최신 프로필 복원
    user:  (() => {
      try {
        const ls = localStorage.getItem('at_user')
        if (ls) return JSON.parse(ls)
        const ss = sessionStorage.getItem('at_user_s')
        if (ss) return JSON.parse(ss)
        return null
      } catch { return null }
    })(),

    setAuth: (token, user) => {
      try {
        localStorage.setItem('at_token', token)
        localStorage.setItem('at_user', JSON.stringify(user))
        // [FIX] sessionStorage 미러링 — localStorage.clear()가 sessionStorage는 건드리지 않음
        sessionStorage.setItem('at_token_s', token)
        // [SYNC FIX] 프로필도 sessionStorage 미러링
        sessionStorage.setItem('at_user_s', JSON.stringify(user))
      } catch(_) {}
      set({ token, user })
      broadcast('AUTH_SET', { token, user })
    },

    logout: () => {
      // [FIX 2026-04-30 v28] 로그아웃 race condition 수정
      //   증상: 간혹 로그아웃이 안 되고 초기 화면으로 재로딩되는 경우 발생
      //   원인: 기존 순서는 (1) localStorage 삭제 → (2) _atLogoutFlag=false → (3) store 초기화
      //         그 사이 storage 이벤트 / WS onclose / 다른 비동기 핸들러가
      //         store.getState() 호출해서 살아있는 token 발견 → localStorage 복원
      //         → 라우터 가드가 토큰 감지 → /chat 유지 → "로그아웃 실패"
      //   수정: store 먼저 비우고, localStorage/cookie/서버는 나중에. broadcast 도 마지막.
      //         _atLogoutFlag 는 localStorage 정리 동안 ON 유지 (storage 리스너에서도 추가 가드)

      // ① store 먼저 초기화 — storage 리스너가 token 검사 시 null 보도록
      get().ws?.close()
      set({
        token: null, user: null, ws: null,
        rooms: [], currentRoom: null,
        noteUnread: 0,
        users: [], tenants: [], onlineUsers: new Set(),
        unread: new Map(),
        pendingDirectRequests: [],
        pendingInvitations: [],
        openWindows: [],
      })

      // ② localStorage 정리 — 인터셉트 우회 플래그 ON 유지
      window._atLogoutFlag = true
      try {
        localStorage.removeItem('at_token')
        localStorage.removeItem('at_user')
        sessionStorage.removeItem('at_token_s')
        sessionStorage.removeItem('at_user_s')
      } catch(_) {}
      window._atLogoutFlag = false

      // ③ 쿠키 정리
      document.cookie = 'at_session=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/'

      // ④ 서버 알림 (fire-and-forget)
      fetch('/talk/api/logout', { method:'POST', credentials:'include' }).catch(()=>{})

      // ⑤ 다른 탭 알림 — 모든 정리 끝난 후 마지막에
      broadcast('LOGOUT', {})
    },

    // ── WebSocket ────────────────────────────────────────
    ws: null,
    setWs: (ws) => set({ ws }),

    // ── Rooms ────────────────────────────────────────────
    rooms: [],
    currentRoom: null,
    unread: new Map(),
    recentlyCleared: new Map(),  // [FIX] clearUnread 후 DB 재적용 방지
    videoParticipants: {},   // { roomId: activeCount }
    videoCallTypes: {},      // { roomId: { userId: 'audio'|'video' } }
    activeCallRoomId: null,  // [1창 제한] 현재 통화 중인 roomId (전역 단일)
    setActiveCallRoomId: (id) => set({ activeCallRoomId: id }),
    lectureActiveRooms: {},  // { roomId: true } — 강의 시작 후 LIVE 표시용

    // ── 전역 통화창 상태 (ChatPage 최상위에서 렌더 — 채팅창 독립) ──────────
    // 음성통화·원격강의를 ChatFloatingWindow 밖에서 렌더함으로써:
    //   - 채팅방을 전환하거나 닫아도 통화창 유지
    //   - 다른 대화창을 열어도 통화창 공존
    //   - 1개 초과 불가: activeCallRoomId 로 보장 (null 아니면 새 통화 시작 거부)
    // callType: 'voice' | 'lecture' | null
    globalCall: null,  // { type:'voice'|'lecture', room, user, ws, ringtone(ref) }
    setGlobalCall: (call) => set({ globalCall: call }),
    clearGlobalCall: () => set({ globalCall: null, activeCallRoomId: null }),

    // [FIX 2026-05-19] 음성통화 방 ID 저장 — CFW remount 시 voiceCallOpen 복원용
    voiceCallRoomId: null,
    voiceCallOtherId: null,
    setVoiceCallRoom: (roomId, otherId) => set({ voiceCallRoomId: roomId, voiceCallOtherId: otherId }),
    clearVoiceCallRoom: () => set({ voiceCallRoomId: null, voiceCallOtherId: null }),
    // [FIX 2026-05-19 v2] 음성통화 UI 상태를 store로 올림 → CFW remount 시 소실 방지
    voiceCallOpen: false,
    voiceExpanded: false,
    voiceEnding: false,
    setVoiceCallOpen:   (v) => set({ voiceCallOpen: v }),
    setVoiceExpanded:   (v) => set({ voiceExpanded: v }),
    setVoiceEnding:     (v) => set({ voiceEnding: v }),

    setRooms: (rooms) => set((state) => ({
      rooms: (rooms||[]).map(r => {
        const base = (r.created_by && !r.ownerId) ? { ...r, ownerId: r.created_by } : r
        // [FIX 2026-06-24] 재조회 시 기존 _last 보존 — 서버 lastMessage 없거나 빈값이면 이전 _last 유지
        const prev = state.rooms?.find(x => x.id === base.id)
        // lastMessage(서버) → _last(클라이언트) 변환
        if (base.lastMessage && String(base.lastMessage).trim() !== '') {
          return {
            ...base,
            _last: {
              content:   base.lastMessage,
              type:      'text',
              createdAt: base.lastMessageAt || base.created_at || new Date().toISOString(),
            }
          }
        }
        // 서버가 lastMessage 안 줬으면 이전 _last 유지 (재조회 시 미리보기 사라짐 방지)
        if (!base._last && prev?._last) {
          return { ...base, _last: prev._last }
        }
        return base
      }),
    })),
    setNoteUnread:  (n) => set({ noteUnread: n }),
    // [FIX 이슈2] 수신확인 실시간 갱신용 tick + 발송취소 ID
    noteReadTick:    0,
    noteCancelledId: null,
    bumpMemoVersion: () => set(s => ({ memoVersion: s.memoVersion + 1 })),
    setUser:        (patch) => set(s => {
      const next = { ...s.user, ...patch }
      // [SYNC FIX] localStorage + sessionStorage 동시 갱신
      // sessionStorage는 localStorage.clear()에 영향받지 않아 탭 복원 시 fallback 역할
      try {
        localStorage.setItem('at_user', JSON.stringify(next))
        sessionStorage.setItem('at_user_s', JSON.stringify(next))
      } catch (_) {}
      return { user: next }
    }),
    setCurrentRoom: (room)  => set({ currentRoom: room }),
    // [FIX] missed_notifications 수신 여부 플래그
    // onopen 후 missed_notifications가 먼저 도착하면 unread-counts 덮어쓰기 방지
    hasMissedNotifications: false,
    setHasMissedNotifications: (v) => set({ hasMissedNotifications: v }),
        // addMessage: store.messages 배열 제거 — 각 창이 local useState로 관리
    // rooms _last 갱신 + unread 카운트 + _msgBus CustomEvent 발송
    // [REFACTOR] broadcast('MESSAGE_NOTIFY') 제거 — 각 탭이 독립 WS에서 직접 처리
    addMessage: (msg) => {
      const s = get()
      const m = {
        id:               msg.id,
        roomId:           msg.roomId   ?? msg.room_id,
        senderId:         msg.senderId ?? msg.sender_id,
        senderName:       msg.senderName ?? msg.sender_name,
        senderTenantName: msg.senderTenantName ?? msg.sender_tenant_name,
        type:             msg.type     ?? msg.msg_type ?? 'text',
        msg_type:         msg.msg_type ?? msg.type,
        content:          msg.content,
        fileName:         msg.fileName ?? msg.file_name,
        fileSize:         msg.fileSize ?? msg.file_size,
        fileUrl:          msg.fileUrl  ?? msg.file_url,
        channelId:        msg.channelId ?? msg.channel_id,
        createdAt:        msg.createdAt ?? msg.created_at,
      }
      if (!m.roomId) return

      // [FIX 2026-06-10] 로컬에 없는 방으로 메시지 수신 → 방 자동 생성(fetch 후 addRoom).
      //   상대가 처음 말을 건 경우(빈 방은 목록에서 숨김 상태) 기존엔 rooms.map 이 매칭 방을
      //   못 찾아 방이 목록에 안 떠 "상대방 메시지 수신 없음" 으로 보였음.
      if (!(s.rooms || []).some(r => r.id === m.roomId) && !_roomFetchInFlight.has(m.roomId)) {
        _roomFetchInFlight.add(m.roomId)
        const _tok = s.token || (typeof localStorage !== 'undefined' ? localStorage.getItem('at_token') : '') || ''
        if (_tok) {
          fetch(`/talk/api/rooms/${m.roomId}`, { headers: { Authorization: `Bearer ${_tok}` } })
            .then(r => (r.ok ? r.json() : null))
            .then(room => { if (room && room.id) get().addRoom(room) })
            .catch(() => {})
            .finally(() => { _roomFetchInFlight.delete(m.roomId) })
        } else {
          _roomFetchInFlight.delete(m.roomId)
        }
      }

      // 강의 시작/종료 시스템 메시지 → lectureActiveRooms 업데이트 (수신자 측 반영)
      if ((m.type === 'system' || m.msg_type === 'system') && m.content) {
        if (m.content.includes('원격강의를 시작했습니다')) {
          set(s => ({
            lectureActiveRooms: { ...(s.lectureActiveRooms || {}), [m.roomId]: true }
          }))
        } else if (m.content.includes('원격강의를 종료했습니다')) {
          console.log('[addMessage] 강의 종료 감지 → lectureActiveRooms 제거', m.roomId)
          set(s => {
            const next = { ...(s.lectureActiveRooms || {}) }
            delete next[m.roomId]
            return { lectureActiveRooms: next }
          })
          // [FIX] 참여자 측 강의창(VideoCallOpen) 자동 종료
          //   발표자가 endAll() → lecture_ended 시스템메시지 수신 → videoCallOpen 리셋
          //   at:closeVideoCall 이벤트를 특정 roomId와 함께 dispatch
          //   ChatFloatingWindow의 기존 at:closeVideoCall 리스너가 처리
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('at:lectureForceEnd', { detail: { roomId: m.roomId } }))
          }
        }
      }

      if (m.type === 'call_record') {
        let _s = {}; try { _s = JSON.parse(m.content||'{}') } catch {}
        console.log('[📞 addMessage: call_record]', { id: m.id, status: _s.status, channelId: m.channelId, roomId: m.roomId })
      }

      // [FIX race] 함수형 updater로 항상 최신 state 기준으로 rooms 갱신
      // get() 스냅샷 후 set()하면 call_invite의 _callPending setState와 배치 충돌 가능
      // → 함수형 set(s => ...) 으로 교체해 _callPending 등 덮어쓰기 방지
      // [FIX 2026-04-29] _recentSenders 추적 추가 — 그룹 아바타에서 "최근 발화자 우선" 표시용
      //   - 시스템 메시지(system/voice_invite/direct_accepted)는 화자가 아니므로 제외
      //   - 최대 8명까지 보관 (RoomAvatar 는 4명만 표시하지만, 멤버 변동 대비 여유분)
      set(latest => {
        const _RECENT_SKIP = ['system', 'voice_invite', 'direct_accepted']
        const _isSystemForRecent = _RECENT_SKIP.includes(m.type)
        const rooms = (latest.rooms||[]).map(r => {
          if (r.id !== m.roomId) return r
          let _recentSenders = r._recentSenders || []
          if (m.senderId && !_isSystemForRecent) {
            _recentSenders = [m.senderId, ..._recentSenders.filter(id => id !== m.senderId)].slice(0, 8)
          }
          return { ...r, _last: m, _recentSenders }
        })
        const openWins    = latest.openWindows || []
        const isOpenWin   = openWins.some(w => w.id === m.roomId)
        const focusedId   = latest.focusedWindowId || null
        const isFocused   = focusedId === m.roomId
        const isMinimized = openWins.some(w => w.id === m.roomId && w._minimized)
        // [FIX 2026-06-18] 통화 메시지(call/call_record)도 unread 카운트 제외 (통화로 뱃지 안 오르게)
        // [CHANGE 2026-06-21] 단, '초대(calling/ringing, 내가 발신 아님)' call_record 는 예외 —
        //   통화·원격강의 초대를 받으면 알림뱃지(미읽음)가 오르도록. (종료/부재중/거절/취소는 계속 제외)
        let _isCallInvite = false
        if (m.type === 'call_record') {
          try {
            const _c = JSON.parse(m.content || '{}')
            const _myId = latest.user?.id
            _isCallInvite = (_c.status === 'calling' || _c.status === 'ringing')
              && (_c.callerId ? _c.callerId !== _myId : m.senderId !== _myId)
          } catch {}
        }
        const SKIP_TYPES  = ['system','voice_invite','direct_accepted','call','call_record']
        const isSystemMsg = (SKIP_TYPES.includes(m.type)
          || (typeof m.content === 'string' && m.content.includes('"callType"')))
          && !_isCallInvite
        // [FIX] currentRoom도 체크 — singleMode에서 openWindows 없이 currentRoom으로 관리할 수 있음
        const currentRoomId = latest.currentRoom?.id || null
        const isCurrentRoom = currentRoomId === m.roomId
        const isBgHidden = typeof document !== 'undefined' && document.hidden
        const hasFocus = typeof document !== 'undefined' && (document.hasFocus?.() ?? true)
        // 강의창/통화창이 열려있으면 채팅창은 백그라운드로 처리 → unread 증가
        const isCallOverlay = !!(latest.videoCallOpen || latest.voiceCallOpen)
        // isActiveWindow: 실제로 해당 방을 보고 있는 경우만 true
        // document.hasFocus() 추가 — 다른 탭/앱으로 전환 시 배지 유지
        const isActiveWindow = !isBgHidden && hasFocus && !isCallOverlay && (
          (isOpenWin && isFocused && !isMinimized) || isCurrentRoom
        )
        if (!isSystemMsg && !isActiveWindow) {
          const unread = latest.unread instanceof Map ? new Map(latest.unread) : new Map(Object.entries(latest.unread || {}))
          unread.set(m.roomId, (unread.get(m.roomId) || 0) + 1)
          return { rooms, unread }
        } else if (isActiveWindow) {
          const unread = latest.unread instanceof Map ? new Map(latest.unread) : new Map(Object.entries(latest.unread || {}))
          unread.delete(m.roomId)
          // [FIX] 활성 창에서 메시지 수신 → DB read 갱신 (다른 OS/기기 동기화)
          const rc = new Map(latest.recentlyCleared || new Map())
          const lastClearedAt = rc.get(m.roomId) || 0
          if (Date.now() - lastClearedAt > 3000) {
            const token = latest.token || (typeof localStorage !== 'undefined' ? localStorage.getItem('at_token') : '') || ''
            if (token) {
              fetch(`/talk/api/rooms/${m.roomId}/read`, {
                method: 'PUT',
                headers: { Authorization: `Bearer ${token}` },
              }).catch(() => {})
              rc.set(m.roomId, Date.now())
            }
          }
          return { rooms, unread, recentlyCleared: rc }
        }
        return { rooms }
      })

      // CustomEvent 버스 — 같은 탭의 CFW가 구독 (store.messages 배열 대체)
      if (typeof window !== 'undefined') {
        // ── video_invite 수신 시 대화창 자동 오픈 + 최소화 해제 ──
        const invType = m.type || m.msg_type
        if (invType === 'video_invite') {
          const state = get()
          const wins  = state.openWindows || []
          const room  = (state.rooms || []).find(r => r.id === m.roomId)
          const win   = wins.find(w => w.id === m.roomId)

          if (win) {
            // 창은 열려있지만 최소화된 경우 → 자동 펼침
            if (win._minimized) {
              set({
                openWindows: wins.map(w =>
                  w.id === m.roomId ? { ...w, _minimized: false } : w
                )
              })
            }
          } else if (room) {
            // 창이 닫혀있는 경우 → 자동 오픈
            const MAX_WINDOWS = 5
            const pruned = wins.length >= MAX_WINDOWS ? wins.slice(1) : wins
            set({ openWindows: [...pruned, { id: room.id, room }] })
          }

          // pendingInvite 저장 — CFW 마운트 후 이 값을 읽어 overlay 표시
          // (창이 새로 열리는 경우 _msgBus 타이밍을 놓칠 수 있으므로 store에 보관)
          set({ pendingInvite: { ...m, _ts: Date.now() } })
          setTimeout(() => {
            // 30초 후 미처리 pendingInvite 자동 제거
            const cur = get().pendingInvite
            if (cur && cur._ts === (get().pendingInvite?._ts)) {
              set({ pendingInvite: null })
            }
          }, 30000)
        }

        // _msgBus는 창 오픈 처리 후 발행 → CFW가 마운트된 상태에서 수신
        // nextTick으로 딜레이해 신규 마운트 CFW도 이벤트 수신 가능하게
        if (m.type === 'call_record') {
          let _s = {}; try { _s = JSON.parse(m.content||'{}') } catch {}
          console.log('[📞 _msgBus dispatch (addMessage)]', { id: m.id, status: _s.status, channelId: m.channelId })
        }
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('_msgBus', { detail: m }))
        }, 50)
      }
    },

    clearUnread: (roomId) => {
      if (!roomId) return
      const s = get()
      const rc = new Map(s.recentlyCleared || new Map())
      const lastCleared = rc.get(roomId) || 0
      const unread = new Map(s.unread instanceof Map ? s.unread : new Map())
      unread.delete(roomId)
      rc.set(roomId, Date.now())
      set({ unread, recentlyCleared: rc })
      broadcast('CLEAR_UNREAD', { roomId })
      // DB PUT /read — 1초 중복 방지, 항상 호출 (다른 OS/기기 동기화)
      const _willPut = Date.now() - lastCleared > 1000
      // [READDBG 2026-06-11] PUT /read 트리거 추적 — 어디서/왜 읽음이 발생하는지.
      //   켜기: window.__READDBG=true. 호출 스택까지 보려면 window.__READDBG_STACK=true
      if (typeof window !== 'undefined' && window.__READDBG) {
        console.log('[READDBG][clearUnread]', { roomId, willPutRead: _willPut, msSinceLast: Date.now() - lastCleared })
        if (window.__READDBG_STACK) console.trace('[READDBG][clearUnread] caller')
      }
      if (_willPut) {
        const token = get().token || localStorage.getItem('at_token') || ''
        if (token) {
          fetch(`/talk/api/rooms/${roomId}/read`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => {})
        }
      }
    },

    // [NEW 2026-07-14] 여러 방 '로컬' 읽음 처리 — 서버는 이미 처리된 뒤(예: bulk read API)에 호출.
    //   clearUnread 를 방마다 부르면 PUT /read 가 N번 중복 발사되므로, 상태만 동기화하는 경로가 필요.
    //   unread 삭제 + recentlyCleared 갱신(= /unread-counts 재조회 시 stale 카운트 재적용 방지)
    //   + 다른 탭 broadcast 까지 clearUnread 와 동일하게 맞춘다.
    clearUnreadLocal: (roomIds) => {
      const ids = (Array.isArray(roomIds) ? roomIds : [roomIds]).filter(Boolean)
      if (!ids.length) return
      const s = get()
      const unread = new Map(s.unread instanceof Map ? s.unread : new Map())
      const rc     = new Map(s.recentlyCleared || new Map())
      const now    = Date.now()
      ids.forEach(id => { unread.delete(id); rc.set(id, now) })
      set({ unread, recentlyCleared: rc })
      ids.forEach(id => broadcast('CLEAR_UNREAD', { roomId: id }))
    },

    // [FIX 2026-07-14] 방 제거 시 unread/recentlyCleared 도 함께 정리 —
    //   기존: rooms 에서만 빼서, 나간 방의 안읽음 수가 unread Map 에 남아
    //   좌측 레일 '채팅' 합계 뱃지(ChatPage: unread.values() 합산)에 유령 카운트로 영구 잔존.
    removeRoom: (roomId) => set(s => {
      const unread = new Map(s.unread instanceof Map ? s.unread : new Map())
      unread.delete(roomId)
      const rc = new Map(s.recentlyCleared || new Map())
      rc.delete(roomId)
      return {
        rooms: (s.rooms||[]).filter(r => r.id !== roomId),
        unread,
        recentlyCleared: rc,
      }
    }),
    addRoom: (room) => {
      if (room.created_by && !room.ownerId) room = { ...room, ownerId: room.created_by }
      const s = get()
      // id 중복 방지
      if ((s.rooms||[]).find(r => r.id === room.id)) return
      // [FIX 이슈3] 같은 멤버 direct 방 중복 방지 — 기존 방 교체
      if (room.type === 'direct' && room.members?.length === 2) {
        const dupIdx = (s.rooms||[]).findIndex(r =>
          r.type === 'direct' &&
          r.id !== room.id &&
          room.members.every(m => r.members?.includes(m))
        )
        if (dupIdx >= 0) {
          // 기존 방을 새 방으로 교체 (중복 X)
          const updated = [...(s.rooms||[])]
          updated[dupIdx] = room
          set({ rooms: updated })
          broadcast('ROOM_CREATED', room)
          return
        }
      }
      set({ rooms: [...(s.rooms||[]), room] })
      broadcast('ROOM_CREATED', room)
    },

    // ── Users / Tenants ──────────────────────────────────
    users:       [],
    tenants:     [],
    onlineUsers: new Set(),
    // [NEW 2026-06-24] 연락처 개인 별칭 (카톡식 rename) — { [userId(string)]: alias }
    //   보는 사람 본인에게만 적용. 표시 우선순위: 별칭 > username.
    contactAliases: {},
    // [NEW 2026-04-24] 사용자별 실시간 상태 — Map<userId(string), 'in_call' | 'in_lecture'>
    userStatuses: new Map(),
    typingUsers: new Map(),
    noteUnread:  0,
    memoVersion: 0,

    setUsers:   (users)   => set(s => ({
      users: (users || []).map(u => _applyAlias(u, s.contactAliases)),
    })),
    // [NEW 2026-06-24] 별칭 맵 전체 교체 (초기 로드) + 기존 users 재스탬프
    setContactAliases: (aliases) => set(s => {
      const map = { ...(aliases || {}) }
      return { contactAliases: map, users: s.users.map(u => _applyAlias(u, map)) }
    }),
    // [NEW 2026-06-24] 별칭 단건 설정/해제 (빈 값 → 삭제) + 해당 user 재스탬프
    setContactAlias: (userId, alias) => set(s => {
      const next = { ...s.contactAliases }
      const key = String(userId)
      if (alias && alias.trim()) next[key] = alias.trim()
      else delete next[key]
      return {
        contactAliases: next,
        users: s.users.map(u => String(u.id) === key ? _applyAlias(u, next) : u),
      }
    }),
    mergeUsers: (newUsers) => set(s => {
      const map = new Map(s.users.map(u => [u.id, u]))
      newUsers.forEach(u => {
        const existing = map.get(u.id)
        if (existing) {
          // 기존 값 보존: 새 데이터에 빠진 필드는 기존 값 유지
          //   - avatarUrl: 멤버/WS 응답엔 아바타 없을 수 있음
          //   - contactStatus: /rooms/:id/members 등 status 없는 응답이 덮어써
          //     차단 뱃지가 방 클릭 시 사라지던 버그 방지 (서버 status 있으면 그게 우선)
          const merged = { ...u }
          if (existing.avatarUrl && !u.avatarUrl) merged.avatarUrl = existing.avatarUrl
          if (existing.contactStatus && u.contactStatus == null) merged.contactStatus = existing.contactStatus
          // [FIX 2026-07-22] isExternalVisible 보존 — 방멤버/파트너/WS 응답엔 이 필드가 없어
          //   undefined 로 덮이면 '외부비공개' 뱃지가 병합 때마다 떴다 사라졌다(표시 불안정) 했다.
          //   새 데이터에 값이 없으면(둘 다 없을 때만 undefined) 기존 값을 유지한다.
          {
            const uHas = (u.isExternalVisible ?? u.is_external_visible)
            const exHas = (existing.isExternalVisible ?? existing.is_external_visible)
            if (uHas === undefined && exHas !== undefined) merged.isExternalVisible = exHas
          }
          map.set(u.id, merged)
        } else {
          map.set(u.id, u)
        }
      })
      // [NEW 2026-06-24] 병합된 모든 user 에 개인 별칭 재적용 (서버 머지가 alias 를 덮어쓰지 않게)
      return { users: [...map.values()].map(u => _applyAlias(u, s.contactAliases)) }
    }),
    patchUser: (userId, patch) => set(s => ({
      users: s.users.map(u => String(u.id) === String(userId)
        ? _applyAlias({ ...u, ...patch }, s.contactAliases)
        : u) // [SYNC FIX Step7] String 정규화
    })),
    setTenants: (tenants) => set({ tenants }),

    setOnlineUsers: (ids) => {
      // [SYNC FIX Step6] String 정규화 — 서버가 숫자 ID를 내려도 has() 비교가 일관되게 동작
      set({ onlineUsers: new Set((ids || []).map(id => String(id))) })
      broadcast('ONLINE_USERS', ids)
    },

    // [NEW 2026-04-24] 사용자 상태 관리 (통화중/강의중)
    setUserStatuses: (statuses) => {
      const m = new Map()
      Object.entries(statuses || {}).forEach(([k, v]) => { if (v) m.set(String(k), v) })
      set({ userStatuses: m })
    },
    setUserStatus: (userId, status) => set(s => {
      const m = new Map(s.userStatuses)
      if (status) m.set(String(userId), status)
      else m.delete(String(userId))
      return { userStatuses: m }
    }),
    // 사용자의 최종 상태 반환: 'in_call' | 'in_lecture' | 'online' | 'offline'
    getUserStatus: (userId) => {
      const s = get()
      const k = String(userId)
      const explicit = s.userStatuses.get(k)
      if (explicit) return explicit
      // [SYNC FIX Step6] onlineUsers Set은 항상 String이므로 String(k)만으로 충분
      return s.onlineUsers.has(k) ? 'online' : 'offline'
    },

    setTyping: (roomId, userId, username, isTyping) => set(s => {
      const outer = new Map(s.typingUsers)
      const inner = new Map(outer.get(roomId) || [])
      isTyping ? inner.set(userId, username) : inner.delete(userId)
      if (inner.size === 0) outer.delete(roomId)
      else outer.set(roomId, inner)
      return { typingUsers: outer }
    }),

    // ── Direct Requests (외부 테넌트 1:1 요청) ─────────────
    pendingDirectRequests: [],   // 내가 받은 요청 목록 { requesterId, requesterName, requesterTenant }

    addPendingDirectRequest: (req) => set(s => {
      if (s.pendingDirectRequests.find(r => r.requesterId === req.requesterId)) return {}
      return { pendingDirectRequests: [req, ...s.pendingDirectRequests] }
    }),
    // 서버 최신값으로 전체 교체 (init/reconnect 시 stale 방지)
    setPendingDirectRequests: (list) => set({ pendingDirectRequests: Array.isArray(list) ? list : [] }),
    // [FIX 2026-05-19] 파트너 초대 대기 목록 (내가 보낸)
    pendingPartnerInvites: [],
    setPendingPartnerInvites: (list) => set({ pendingPartnerInvites: Array.isArray(list) ? list : [] }),
    addPendingPartnerInvite: (inv) => set(s => ({
      pendingPartnerInvites: [...(s.pendingPartnerInvites||[]).filter(i => i.email !== inv.email), inv]
    })),
    removePendingPartnerInvite: (email) => set(s => ({
      pendingPartnerInvites: (s.pendingPartnerInvites||[]).filter(i => i.email !== email)
    })),

    // [FIX 2026-05-08 v6] 종료된 알림 이력 ───────────────────────
    // 정책 — A: 실시간 알림 보존 + 종료 시 disable 처리
    // 종료 사유: 'lecture_ended' | 'no_answer' | 'sender_cancelled' | 'rejected'
    // 구조: { id, kind, callType, senderId, senderName, message, micPolicy, roomId, endedAt, endReason }
    endedInvites: (() => {
      try {
        const raw = localStorage.getItem('at_ended_invites') || '[]'
        const list = JSON.parse(raw)
        // 1주일 이상 된 항목 자동 정리
        const cutoff = Date.now() - 7*24*60*60*1000
        return Array.isArray(list) ? list.filter(x => x.endedAt > cutoff) : []
      } catch { return [] }
    })(),
    addEndedInvite: (entry) => set(s => {
      // 중복 방지 — 같은 roomId + senderId + endedAt 근접 (5초) 한 항목 무시
      const dup = (s.endedInvites || []).find(e =>
        e.roomId === entry.roomId &&
        e.senderId === entry.senderId &&
        Math.abs((e.endedAt||0) - (entry.endedAt||0)) < 5000
      )
      if (dup) return {}
      const newEntry = {
        id: `ended_${entry.roomId}_${entry.endedAt || Date.now()}`,
        endedAt: Date.now(),
        ...entry,
      }
      const next = [newEntry, ...(s.endedInvites || [])].slice(0, 50)  // 최대 50개
      try { localStorage.setItem('at_ended_invites', JSON.stringify(next)) } catch {}
      return { endedInvites: next }
    }),
    removeEndedInvites: (ids) => set(s => {
      const idsSet = new Set(ids)
      const next = (s.endedInvites || []).filter(e => !idsSet.has(e.id))
      try { localStorage.setItem('at_ended_invites', JSON.stringify(next)) } catch {}
      return { endedInvites: next }
    }),
    clearEndedInvites: () => set(() => {
      try { localStorage.setItem('at_ended_invites', JSON.stringify([])) } catch {}
      return { endedInvites: [] }
    }),

    // ── 알림 이력 ───────────────────────────────────────────
    // 구조: { id, type, title, body, status, createdAt }
    // type: 'group_invite'|'direct_request'|'direct_accepted'|'direct_rejected'
    // status: 'pending'|'accepted'|'rejected'|'blocked'
    notifHistory: (() => {
      try { return JSON.parse(localStorage.getItem('at_notif_history') || '[]') } catch { return [] }
    })(),
    addNotifHistory: (item) => set(s => {
      const entry = { ...item, id: Date.now() + Math.random(), createdAt: new Date().toISOString() }
      const next = [entry, ...s.notifHistory].slice(0, 20)
      try { localStorage.setItem('at_notif_history', JSON.stringify(next)) } catch {}
      return { notifHistory: next }
    }),
    updateNotifHistory: (id, patch) => set(s => {
      const next = s.notifHistory.map(h => h.id === id ? { ...h, ...patch } : h)
      try { localStorage.setItem('at_notif_history', JSON.stringify(next)) } catch {}
      return { notifHistory: next }
    }),
    clearNotifHistory: () => {
      try { localStorage.removeItem('at_notif_history') } catch {}
      set({ notifHistory: [] })
    },

    removePendingDirectRequest: (requesterId) => set(s => ({
      pendingDirectRequests: s.pendingDirectRequests.filter(r => r.requesterId !== requesterId)
    })),

    // ── Invitations ──────────────────────────────────────
    pendingInvitations: [],


    setPendingInvitations: (list) => set({ pendingInvitations: list }),

    addPendingInvitation: (inv) => set(s => {
      // [버그수정] invitationId 또는 동일 roomId 중복 방지
      const isDup = s.pendingInvitations.find(i =>
        i.id === inv.id || (inv.roomId && String(i.roomId) === String(inv.roomId))
      )
      if (isDup) return {}
      return { pendingInvitations: [inv, ...s.pendingInvitations] }
    }),

    removePendingInvitation: (id) => set(s => ({
      pendingInvitations: s.pendingInvitations.filter(i => i.id !== id)
    })),

    // [NEW 2026-06-24] 메시지 삭제 시 채팅목록 미리보기 실시간 갱신
    //   삭제된 메시지가 그 방의 마지막 메시지(_last)이면 '메시지가 삭제되었습니다'로 교체
    markRoomMsgDeleted: (roomId, msgId) => set(s => ({
      rooms: (s.rooms||[]).map(r => {
        if (r.id !== roomId) return r
        const lastId = r._last?.id || r._last?.messageId
        if (String(lastId) === String(msgId)) {
          return { ...r, _last: { ...r._last, content: '메시지가 삭제되었습니다', isDeleted: true, type: 'text' } }
        }
        return r
      }),
    })),

    updateRoomMembers: (roomId, members) => set(s => ({
      rooms: (s.rooms||[]).map(r =>
        r.id === roomId ? { ...r, members } : r
      ),
      currentRoom: s.currentRoom?.id === roomId
        ? { ...s.currentRoom, members }
        : s.currentRoom,
      // openWindows의 room.members도 동기화 → GroupAvatar 즉시 반영
      openWindows: (s.openWindows||[]).map(w =>
        w.id === roomId ? { ...w, room: { ...w.room, members } } : w
      ),
    })),

    // ── 그룹 설정 아이콘 배지 ──────────────────────────────
    groupSettingsBadges: {},
    setGroupSettingsBadge: (roomId, val) => set(s => ({
      groupSettingsBadges: { ...s.groupSettingsBadges, [roomId]: val },
    })),
    clearGroupSettingsBadge: (roomId) => set(s => {
      const next = { ...s.groupSettingsBadges }
      delete next[roomId]
      return { groupSettingsBadges: next }
    }),

    // ── 강퇴 알림 ────────────────────────────────────────
    kickedAlert: null,
    setKickedAlert: (alert) => set({ kickedAlert: alert }),
    clearKickedAlert: () => set({ kickedAlert: null }),

    // ── [추가] In-App Toast (포그라운드 알림) ────────────
    // useWebSocket의 notify()가 탭 활성 상태일 때 OS 알림 대신 여기에 추가
    inAppToasts: [],

    addInAppToast: ({ title, body, tag, kind, requesterId, roomId }) => {
      const id = `${tag || 'toast'}_${Date.now()}`
      set(s => ({
        // 동일 tag가 이미 있으면 교체 (중복 방지), 없으면 추가
        inAppToasts: [
          ...s.inAppToasts.filter(t => t.tag !== tag),
          { id, title, body, tag, kind, requesterId, roomId },
        ]
      }))
      // direct_request / call 알림은 자동 제거 안 함 (버튼 있거나 대기음 종료까지 유지)
      if (kind !== 'direct_request' && kind !== 'call') {
        setTimeout(() => {
          set(s => ({ inAppToasts: s.inAppToasts.filter(t => t.id !== id) }))
        }, 4000)
      }
    },

    removeInAppToast: (id) => set(s => ({
      inAppToasts: s.inAppToasts.filter(t => t.id !== id),
    })),

    // ── 멀티 플로팅 채팅 창 목록 ────────────────────────
    openWindows: [],   // [{id, room}] — 최대 10개 제한
    focusedWindowId: null,

    // ── 플로팅 패널 트레이 (최소화된 창 목록) ────────────
    // { id, title, icon, color, onRestore }
    floatingTray: [],
    addTrayItem:    (item) => set(s => ({
      floatingTray: s.floatingTray.find(t => t.id === item.id)
        ? s.floatingTray
        : [...s.floatingTray, item],
    })),
    removeTrayItem: (id) => set(s => ({
      floatingTray: s.floatingTray.filter(t => t.id !== id),
    })),
  }
})

export default useStore