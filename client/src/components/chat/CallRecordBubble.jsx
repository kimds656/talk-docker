// 경로: client/src/components/chat/CallRecordBubble.jsx
// 기능: 통화·강의 기록 말풍선
//   상태별: 요청 / 부재중 / 거절(됨) / 취소 / 통화완료+시간+녹취 / 강의종료+시간+녹취

import { useState, useEffect } from 'react'

// [2026-06-21] 채널별 시스템 녹취 존재여부 캐시 (말풍선 다운로드 버튼 표시용)
const _egressRecCache = new Map()

export default function CallRecordBubble({ msg, myId, onCallback }) {
  let data = {}
  try { data = JSON.parse(msg.content || '{}') } catch {}
  const {
    callType = 'voice',
    status   = 'ended',
    duration = 0,
    callerId,
    recordingId,
    recordingDuration,
    isGroup = false,
    channelId: _cidFromData,
  } = data
  const callChannelId = _cidFromData || msg.channelId || null

  const effectiveMyId = myId || msg._myId
  const isMine = callerId
    ? (callerId === effectiveMyId)
    : (msg.senderId === effectiveMyId)

  // [CHANGE 2026-06-21] invite 모델 통일 — 1:1·그룹·강의 구분 없이, 내가 보낸 게 아닌
  //   '진행 중(calling/connected)' 통화 말풍선이면 '입장' 링크 노출. (수신 팝업/링잉 대체)
  const canJoinGroup = !isMine && (status === 'calling' || status === 'connected')
  const joinCall = () => {
    window.dispatchEvent(new CustomEvent('at:openVideoCall', { detail: { roomId: msg.roomId, callType } }))
  }

  // 다운로드 소스 — recordingId(서버 녹취) 우선, 없으면 rec_saved downloadUrl
  let downloadUrl  = null
  let downloadName = '녹취파일.wav'
  if (status === 'ended') {
    if (recordingId) {
      const base = (window.AT_API_BASE || '/talk/api').replace(/\/api$/, '')
      downloadUrl  = `${base}/api/recordings/${recordingId}/download`
      downloadName = `녹취_${recordingId.slice(0,8)}.wav`
    } else if (data.downloadUrl) {
      downloadUrl  = data.downloadUrl
      downloadName = data.fileName || '녹취파일.wav'
    }
  }

  const isLecture  = callType === 'lecture'
  const isVideo    = callType === 'video'
  const isCalling  = status === 'calling'
  const isMissed   = status === 'missed'
  const isReject   = status === 'rejected'
  const isCancel   = status === 'cancelled'
  const isEnded    = status === 'ended'
  // [2026-06-21] 시스템 녹취 존재할 때만 다운로드 버튼 — 존재확인 API + 저장완료 WS 재확인
  const [recDownloadable, setRecDownloadable] = useState(
    () => (callChannelId && _egressRecCache.get(callChannelId)?.canDownload) || false)
  useEffect(() => {
    if (status !== 'ended' || !callChannelId) return
    let cancelled = false
    const check = () => {
      const cached = _egressRecCache.get(callChannelId)
      if (cached?.canDownload) { setRecDownloadable(true); return }
      const token = localStorage.getItem('at_token') || ''
      fetch(`/talk/api/call-recordings/by-channel/${callChannelId}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
        .then(r => r.ok ? r.json() : { exists:false, canDownload:false })
        .then(j => {
          const info = { exists: !!j.exists, canDownload: !!j.canDownload }
          _egressRecCache.set(callChannelId, info)
          if (!cancelled) setRecDownloadable(info.canDownload)
        }).catch(() => {})
    }
    check()
    const onReady = (e) => { if (String(e.detail?.channelId) === String(callChannelId)) { _egressRecCache.delete(callChannelId); check() } }
    window.addEventListener('at:recordingReady', onReady)
    return () => { cancelled = true; window.removeEventListener('at:recordingReady', onReady) }
  }, [status, callChannelId])
  const isNegative = isMissed || isReject || isCancel

  const fmtDur = s => (!s || s <= 0) ? '00:00' : s >= 60
    ? `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`
    : `00:${String(s).padStart(2,'0')}`

  // 실제 녹취 재생시간 (recordingDuration 있으면 우선)
  const effectiveDur = recordingDuration || duration
  const durStr = fmtDur(effectiveDur)

  // ── 레이블 ──────────────────────────────────────────────
  // [FIX 2026-05-19] "통화종료" → "종료" 로 간결화
  // [CHANGE 2026-08-07] 강의는 '초대'가 아니라 '열림' 안내다.
  //   통화는 상대의 즉시 응답을 요구하는 호출(벨+수신화면)이지만, 강의는 방이 열렸다는 알림일 뿐이라
  //   문구만으로 성격이 구분되어야 한다. 서버도 강의 초대는 VoIP/CallKit 을 태우지 않는다.
  const label = isCalling
    ? (isLecture ? '강의방을 열었습니다' : '통화방 초대')
    : isMissed   ? '부재중'
    : isCancel   ? '취소'
    : isReject   ? '거절'                       // [CHANGE 2026-07-30] '거절됨' → '거절' 통일
    : isLecture  ? `종료  ${durStr}`
    : isVideo    ? `종료  ${durStr}`
    : `종료  ${durStr}`

  // ── 아이콘 및 색상 설정 ─────────────────────────────────
  // [FIX 2026-05-19] 발신자(내) 말풍선 색 변경에 맞춰 텍스트/아이콘 검정으로
  //   기존: isMine 일 때 흰 글씨/흰 아이콘 → 옅은 블루 배경에서 안 보임
  //   변경: 양측 모두 검정 텍스트 + 아이콘은 진한 블루 톤으로
  // [CHANGE 2026-07-05] 통화 말풍선도 일반 말풍선과 통일: 내 메시지=옅은 테마 틴트, 상대=흰 바탕
  const bubbleBg   = isMine ? 'var(--accent-light)' : '#ffffff'
  const borderCss  = isMine ? '1px solid rgba(0,0,0,0.05)' : '1.5px solid #9ca3af'
  const textCol    = '#1c1c1e'
  const subCol     = '#4b5563'

  // [CHANGE 2026-07-05] 전화 아이콘 배경(칩) 삭제 → 아이콘만. 상태별 색:
  //   정상종료(ended)=초록 / 부재중·거절·취소=검정
  const iconBoxBg  = 'transparent'
  const iconCol    = isEnded ? '#16A34A' : '#1c1c1e'
  // 부정 상태도 또렷한 검정 (흐림 제거)
  const iconOpacity = 1

  const PHONE = "M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1C10.29 21 3 13.71 3 4.5c0-.55.45-1 1-1H8c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.24 1.01L6.6 10.8z"

  // [CHANGE 2026-07-05] 모든 아이콘 '면(fill)' 솔리드 글리프로 통일 (선/stroke 제거).
  //   상태 구분은 색(정상종료=초록/부재중·거절=검정) + 라벨로 하므로 아이콘은 솔리드 전화로 통일.
  const LECTURE = "M3 4h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-7v2h3a1 1 0 0 1 0 2H7a1 1 0 0 1 0-2h3v-2H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm9 3.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"
  const VIDEO   = "M4 6h11a1 1 0 0 1 1 1v3.2l4.4-3.05A1 1 0 0 1 22 8v8a1 1 0 0 1-1.6.8L16 13.8V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z"

  const IconSvg = () => {
    const c = iconCol
    // [CHANGE 2026-07-07] 통화/강의/영상 구분 없이 전부 전화 아이콘으로 통일.
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" opacity={iconOpacity}>
        <path fill={c} d={PHONE}/>
      </svg>
    )
  }

  const handleDownload = (e) => {
    e.stopPropagation()
    const token = localStorage.getItem('at_token') || ''
    fetch(downloadUrl, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then(r => {
        if (!r.ok) { alert('다운로드 실패'); return null }
        return r.blob()
      })
      .then(blob => {
        if (!blob) return
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url; a.download = downloadName
        document.body.appendChild(a); a.click()
        setTimeout(() => { URL.revokeObjectURL(url); a.remove() }, 1000)
      })
      .catch(() => alert('다운로드 오류'))
  }

  // [NEW 2026-06-21] 시스템 녹취(서버, egress) — 채널 기준 wav 다운로드(참여자만, 서버 검증).
  const handleEgressDownload = (e) => {
    e.stopPropagation()
    if (!callChannelId) return
    const token = localStorage.getItem('at_token') || ''
    fetch(`/talk/api/call-recordings/by-channel/${callChannelId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async r => {
        if (!r.ok) { const j = await r.json().catch(() => ({})); alert(j.error || '녹취 다운로드 실패'); return null }
        return r.blob()
      })
      .then(blob => {
        if (!blob) return
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url; a.download = `통화녹취_${String(callChannelId).slice(0,8)}.wav`
        document.body.appendChild(a); a.click()
        setTimeout(() => { URL.revokeObjectURL(url); a.remove() }, 1000)
      })
      .catch(() => alert('녹취 다운로드 오류'))
  }

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      padding: '8px 12px',
      background: bubbleBg,
      border: borderCss,
      borderRadius: isMine ? '14px 4px 14px 14px' : '4px 14px 14px 14px',  // [CHANGE 2026-07-05] 방향 꼬리
      minWidth: 110,
      maxWidth: canJoinGroup ? 320 : 240,
      boxShadow: '0 1px 4px rgba(0,0,0,.08)',
    }}>
      {/* [CHANGE 2026-07-05] 아이콘 배경(칩) 삭제 — 아이콘만 표시 */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
        <IconSvg/>
      </div>

      {/* 텍스트 */}
      {/* [FIX 2026-05-19] 모든 말풍선 글씨 검정으로 통일 (부재중/취소/거절도 또렷이 보이도록) */}
      <span style={{
        fontSize: 12.5,
        fontWeight: 400,
        color: textCol,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        flex: 1,
      }}>
        {label}
      </span>

      {/* [NEW 2026-06-12] 그룹 통화 입장하기 */}
      {canJoinGroup && (
        <button
          onClick={joinCall}
          title="통화 입장하기"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 5,
            padding: '5px 11px', borderRadius: 8, border: 'none', cursor: 'pointer',
            flexShrink: 0, background: 'var(--accent, #315c9c)', color: '#ffffff',
            fontSize: 12, fontWeight: 500, fontFamily: 'inherit',
          }}
        >
          {/* [CHANGE 2026-06-22] 입장 버튼 전화아이콘 제거 — 텍스트만 */}
          입장
        </button>
      )}

      {/* 다운로드 버튼 */}
      {downloadUrl && (
        <button
          onClick={handleDownload}
          title="녹취 다운로드"
          style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 24, height: 24,
            borderRadius: 6,
            border: 'none',
            cursor: 'pointer',
            flexShrink: 0,
            background: '#eef1f6',
            color: '#4b5563',
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="3" x2="12" y2="16"/>
            <polyline points="7 11 12 16 17 11"/>
            <line x1="4" y1="21" x2="20" y2="21"/>
          </svg>
        </button>
      )}

      {/* [NEW 2026-06-21] 시스템 녹취 wav 다운로드 (종료된 통화, 참여자만 — 서버 검증) */}
      {isEnded && callChannelId && recDownloadable && (
        <button
          onClick={handleEgressDownload}
          title="통화 녹취 다운로드 (wav)"
          style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 24, height: 24, borderRadius: 6, border: 'none', cursor: 'pointer',
            flexShrink: 0, marginLeft: 4,
            background: '#e6f4ec', color: '#2f7d52',
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v10"/><polyline points="7 9 12 14 17 9"/>
            <rect x="4" y="18" width="16" height="3" rx="1"/>
          </svg>
        </button>
      )}
    </div>
  )
}
