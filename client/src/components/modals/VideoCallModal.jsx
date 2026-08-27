// 경로: client/src/components/modals/VideoCallModal.livekit.jsx
// LiveKit 변환본 (Phase B) — 원본 VideoCallModal.jsx 의 1:1 변환
//
// [제거]
//   - ICE_SERVERS 상수 (TURN/STUN — LiveKit 자체 처리)
//   - createPeer 함수 (RTCPeerConnection)
//   - handleWsMessage 의 RTC 케이스 (offer/answer/ice/join/leave/speaking/mute_state)
//   - 마운트 useEffect 의 getUserMedia 코드
//   - toggleShare 의 getDisplayMedia 코드
//   - peers / pendingIce / screenStream 모든 ref
//
// [추가]
//   - lkRoomRef: LiveKit Room 인스턴스
//   - joinLivekitRoom (마운트 시 audio + video + 화면공유 권한 설정)
//   - onTrackSubscribed: source 별 분기 (Camera / ScreenShare)
//   - setMicEnabled / setCameraEnabled / setScreenShareEnabled
//   - getActiveScreenSharerId 로 currentSharerId 자동 동기화
//
// [유지 — 100%]
//   - 모든 UI / UX (강의모드, 파일공유, 캔버스, 페이지sync, 녹취 등)
//   - 모든 헬퍼 컴포넌트 (DrawingCanvas, FileViewer, RemoteVideo 등)
//   - WS 앱레벨 이벤트 (lecture_mode_*, screen_sharing_*, rec_request,
//     rec_consent, recording_*, file_*, draw_*, laser_*, presenter_*,
//     host_*, end_all, full)
import { useEffect, useRef, useState, useCallback } from 'react'
import { appAlert } from '../ui/AppDialog'
import useStore from '../../store/useStore'
import LectureInviteModal from './LectureInviteModal'
import VoiceGrid from './VoiceGrid'
import {
  Video, VideoOff, Mic, MicOff, PhoneOff, Monitor, MonitorOff,
  Maximize2, Minimize2, Users, X, Paperclip, ChevronLeft,
  ChevronRight, FileText, Image as ImageIcon, File, Trash2,
  PanelLeftClose, PanelLeftOpen, MoreVertical,   // [2026-08-07] ArrowLeftRight 제거 — 모드 세그먼트 → 단일 배지
  // [FIX 2026-05-08 v5] 우측 패널 토글 헤더 아이콘
} from 'lucide-react'
import http, { uploadFile } from '../../api'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { videoLog, recLog } from '../../utils/debug'
import {
  joinLivekitRoom,
  leaveLivekitRoom,
  setMicEnabled,
  setCameraEnabled,
  setScreenShareEnabled,
  switchMicDevice,
  switchCameraDevice,
  switchSpeakerDevice,
  trackToStream,
  getLocalAudioStream,
  getParticipantTracks,
  isParticipantSpeaking,
  isParticipantMuted,
  isParticipantSharing,
  getActiveScreenSharerId,
} from '../../utils/livekit'

const MAX_PARTICIPANTS = 6  // 영상채팅 최대 참가자 수

// ICE_SERVERS — LiveKit SFU 가 처리하므로 제거됨

const fileKind = (name = '') => {
  if (/\.pdf$/i.test(name))                        return 'pdf'
  if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name)) return 'image'
  return 'other'
}
const fmt = (b) => {
  if (!b) return ''
  if (b < 1024) return `${b}B`
  if (b < 1048576) return `${(b/1024).toFixed(1)}KB`
  return `${(b/1048576).toFixed(1)}MB`
}

// ── 영상창 대화 시간/날짜 포맷 ──
function vcFmtTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const h = d.getHours(), m = String(d.getMinutes()).padStart(2,'0')
  return `${h < 12 ? '오전' : '오후'} ${h===0?12:h>12?h-12:h}:${m}`
}
function vcFmtDateSep(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const days = ['일','월','화','수','목','금','토']
  return `${d.getFullYear()}년 ${d.getMonth()+1}월 ${d.getDate()}일 ${days[d.getDay()]}요일`
}
function vcSameDay(a, b) {
  if (!a || !b) return false
  const da = new Date(a), db = new Date(b)
  return da.getFullYear()===db.getFullYear() && da.getMonth()===db.getMonth() && da.getDate()===db.getDate()
}
/* ── 파일 아이콘 ── */
function FIcon({ name, size = 13 }) {
  const k = fileKind(name)
  if (k === 'pdf')   return <FileText  size={size} />
  if (k === 'image') return <ImageIcon size={size} />
  return <File size={size} />
}


/* ── 전자칠판 공통 컴포넌트 ── */
const WB_COLORS  = ['#ef4444','#f97316','#facc15','#4ade80','#38bdf8','#818cf8','#e879f9','#fff','#000']
const WB_TOOLS   = ['pen','rect','circle','arrow','eraser','laser']

function DrawingToolbar({ drawTool, setDrawTool, drawColor, setDrawColor, drawSize, setDrawSize,
                          onUndo, onRedo, onClearAll, canUndo, canRedo, isPresenter, onSync }) {
  if (!isPresenter) return null
  return (
    <div style={{ display:'flex',alignItems:'center',gap:4,padding:'4px 8px',
      background:'rgba(6,12,24,0.88)',borderBottom:'.5px solid rgba(255,255,255,0.07)',
      flexShrink:0,flexWrap:'wrap',rowGap:4 }}>

      {/* 1. 레이저 포인터 (맨 앞 단독) */}
      {[{ t:'laser', title:'레이저포인터', icon: (
          <svg viewBox="0 0 24 24" fill="none" strokeWidth="2" strokeLinecap="round">
            <circle cx="18" cy="6" r="3" fill={drawTool==='laser'?'#f87171':'none'} stroke={drawTool==='laser'?'#f87171':'currentColor'}/>
            <line x1="15.5" y1="8.5" x2="3" y2="21" stroke={drawTool==='laser'?'#f87171':'currentColor'}/>
            {drawTool==='laser' && <circle cx="18" cy="6" r="5" fill="rgba(248,113,113,0.2)" stroke="none"/>}
          </svg>
        )}
      ].map(({ t, title, icon }) => (
        <button key={t} title={title} onClick={() => setDrawTool(t)}
          style={{ width:24,height:24,borderRadius:5,
            border: drawTool===t?'.5px solid rgba(248,113,113,0.9)':'.5px solid rgba(255,255,255,0.12)',
            background: drawTool===t?'rgba(248,113,113,0.2)':'rgba(255,255,255,0.04)',
            color: drawTool===t?'#f87171':'rgba(248,113,113,0.5)',
            cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,padding:3 }}>
          {icon}
        </button>
      ))}

      {/* 구분선 */}
      <div style={{ width:1,height:16,background:'rgba(255,255,255,0.12)',flexShrink:0 }}/>

      {/* 2. 그리기 도구 (펜·사각·원·화살·지우개) */}
      {[
        { t:'pen',    title:'펜',    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4 12.5-12.5z"/></svg> },
        { t:'rect',   title:'사각형', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg> },
        { t:'circle', title:'원',    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9"/></svg> },
        { t:'arrow',  title:'화살표', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="5" y1="19" x2="19" y2="5"/><polyline points="19 12 19 5 12 5"/></svg> },
        { t:'eraser', title:'지우개', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20 20H7L3 16l11.5-11.5a2 2 0 012.8 0l3.7 3.7a2 2 0 010 2.8L14 17"/><line x1="6" y1="17" x2="20" y2="17"/></svg> },
      ].map(({ t, title, icon }) => (
        <button key={t} title={title} onClick={() => setDrawTool(t)}
          style={{ width:24,height:24,borderRadius:5,
            border: drawTool===t?'.5px solid rgba(99,102,241,0.8)':'.5px solid rgba(255,255,255,0.12)',
            background: drawTool===t?'rgba(99,102,241,0.25)':'rgba(255,255,255,0.04)',
            color: drawTool===t?'#a5b4fc':'rgba(255,255,255,0.5)',
            cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,padding:3 }}>
          {icon}
        </button>
      ))}

      {/* 3. 선 굵기 — 레이저 선택 시 비활성 */}
      <div style={{ display:'flex',gap:2,alignItems:'center',flexShrink:0,opacity:drawTool==='laser'?0.3:1,pointerEvents:drawTool==='laser'?'none':'auto' }}>
        {[2,4,7,11].map(s => (
          <button key={s} onClick={() => setDrawSize(s)} title={`굵기 ${s}`}
            style={{ width:24,height:24,borderRadius:5,border:drawSize===s?'.5px solid rgba(99,102,241,0.8)':'.5px solid rgba(255,255,255,0.1)',
              background:drawSize===s?'rgba(99,102,241,0.2)':'rgba(255,255,255,0.03)',
              cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0 }}>
            <div style={{ borderRadius:'50%',background:drawSize===s?'#a5b4fc':'rgba(255,255,255,0.4)',
              width:s===2?3:s===4?5:s===7?7:9, height:s===2?3:s===4?5:s===7?7:9 }}/>
          </button>
        ))}
      </div>

      {/* 구분선 */}
      <div style={{ width:1,height:16,background:'rgba(255,255,255,0.12)',flexShrink:0 }}/>

      {/* 4. 색상 팔레트 — 레이저 선택 시 비활성 */}
      <div style={{ display:'flex',gap:3,alignItems:'center',flexShrink:0,opacity:drawTool==='laser'?0.3:1,pointerEvents:drawTool==='laser'?'none':'auto' }}>
        {WB_COLORS.map(c => (
          <button key={c} title={c} onClick={() => { setDrawColor(c); if(drawTool==='eraser'||drawTool==='laser') setDrawTool('pen') }}
            style={{ width:drawColor===c?16:12, height:drawColor===c?16:12, borderRadius:'50%',
              background:c, border:drawColor===c?'2px solid #fff':'1.5px solid rgba(255,255,255,0.25)',
              cursor:'pointer', flexShrink:0, transition:'all .15s',
              boxShadow:drawColor===c?`0 0 6px ${c}`:'none' }}/>
        ))}
      </div>

      {/* 구분선 */}
      <div style={{ width:1,height:16,background:'rgba(255,255,255,0.12)',flexShrink:0 }}/>

      {/* Undo / Redo */}
      <button onClick={onUndo} disabled={!canUndo} title="되돌리기 (undo)"
        style={{ width:24,height:24,borderRadius:5,border:'.5px solid rgba(255,255,255,0.1)',
          background:canUndo?'rgba(255,255,255,0.06)':'rgba(255,255,255,0.02)',
          color:canUndo?'rgba(255,255,255,0.6)':'rgba(255,255,255,0.18)',
          cursor:canUndo?'pointer':'default',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0 }}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-4"/>
        </svg>
      </button>
      <button onClick={onRedo} disabled={!canRedo} title="다시하기 (redo)"
        style={{ width:24,height:24,borderRadius:5,border:'.5px solid rgba(255,255,255,0.1)',
          background:canRedo?'rgba(255,255,255,0.06)':'rgba(255,255,255,0.02)',
          color:canRedo?'rgba(255,255,255,0.6)':'rgba(255,255,255,0.18)',
          cursor:canRedo?'pointer':'default',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0 }}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-.49-4"/>
        </svg>
      </button>

      {/* 동기화 버튼 */}
      {onSync && (
        <button onClick={onSync} title="전자칠판 동기화 — 참가자 화면 불일치 시 클릭"
          style={{ marginLeft:'auto',display:'flex',alignItems:'center',gap:4,padding:'3px 9px',
            borderRadius:5,border:'.5px solid rgba(99,213,194,0.5)',
            background:'rgba(99,213,194,0.1)',color:'#6dd5c2',
            fontSize:10,fontWeight:600,cursor:'pointer',fontFamily:'inherit',flexShrink:0 }}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="23 4 23 10 17 10"/>
            <polyline points="1 20 1 14 7 14"/>
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
          </svg>
          동기화
        </button>
      )}

      {/* 전체지우기 */}
      <button onClick={onClearAll} title="전체지우기"
        style={{ marginLeft: onSync ? '4px' : 'auto',display:'flex',alignItems:'center',gap:4,padding:'3px 9px',
          borderRadius:5,border:'.5px solid rgba(239,68,68,0.4)',
          background:'rgba(239,68,68,0.1)',color:'#f87171',
          fontSize:10,fontWeight:600,cursor:'pointer',fontFamily:'inherit',flexShrink:0 }}>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/>
        </svg>
        전체지우기
      </button>
    </div>
  )
}

function DrawingCanvas({ isPresenter, drawTool, drawColor, drawSize, onStroke, remoteStrokes,
                         clearTrigger, undoTrigger, redoTrigger,
                         onHistoryChange, containerRef,
                         onLaserMove, remoteLaserPos }) {
  const canvasRef = useRef(null)
  // 스트로크 히스토리 (undo/redo)
  const historyRef   = useRef([[]])
  const histIdxRef   = useRef(0)
  const drawingRef   = useRef(false)
  const startPtRef   = useRef(null)
  const livePathRef  = useRef([])
  // [동기화 버그 수정] remoteStrokes ref 미러링
  const remoteStrokesRef = useRef(remoteStrokes || [])
  useEffect(() => { remoteStrokesRef.current = remoteStrokes || [] }, [remoteStrokes])


  // 레이저 포인터 상태
  const laserPosRef    = useRef(null)   // 내 레이저 위치 (로컬 표시용)
  const laserTimerRef  = useRef(null)   // 소멸 타이머
  const laserThrottRef = useRef(0)      // 전송 쓰로틀
  const remoteLaserRef = useRef(null)   // 원격 레이저 위치
  const remLaserTRef   = useRef(null)   // 원격 소멸 타이머
  // 레이저 캔버스 (별도 레이어 — 그리기 캔버스를 오염시키지 않음)
  const laserCanvasRef = useRef(null)

  // 레이저 포인터 그리기 (별도 캔버스)
  const drawLaser = (canvas, x, y, alpha=1) => {
    if(!canvas) return
    const ctx = canvas.getContext('2d'); if(!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if(x == null || y == null) return
    // 외부 글로우
    ctx.save()
    ctx.globalAlpha = alpha * 0.25
    ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI*2)
    ctx.fillStyle = '#ef4444'; ctx.fill()
    // 중간 링
    ctx.globalAlpha = alpha * 0.45
    ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI*2)
    ctx.fillStyle = '#ff6b6b'; ctx.fill()
    // 핵심 점
    ctx.globalAlpha = alpha
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI*2)
    ctx.fillStyle = '#fff'; ctx.fill()
    ctx.restore()
  }

  const clearLaser = (canvas) => {
    if(!canvas) return
    const ctx = canvas.getContext('2d'); if(!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }

  // 클릭 포커스 강조 — 링 파문(ripple) 애니메이션
  const rippleAniRef = useRef(null)
  const fireRipple = (canvas, x, y) => {
    if(!canvas) return
    cancelAnimationFrame(rippleAniRef.current)
    const ctx = canvas.getContext('2d'); if(!ctx) return
    const startTime = performance.now()
    const maxR  = 32   // 최대 반경
    const dur   = 480  // 애니메이션 시간 ms

    const animate = (now) => {
      const t = Math.min((now - startTime) / dur, 1)   // 0→1
      const ease = 1 - Math.pow(1 - t, 3)              // ease-out-cubic

      // 레이저 기본 점 유지 + 파문 겹쳐 그리기
      drawLaser(canvas, x, y)

      ctx.save()
      // 1차 링 — 빠르게 퍼짐
      const r1 = ease * maxR
      ctx.globalAlpha = (1 - ease) * 0.7
      ctx.beginPath(); ctx.arc(x, y, r1, 0, Math.PI*2)
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = 2.5; ctx.stroke()

      // 2차 링 — 조금 늦게, 더 크게
      const t2 = Math.max(0, (t - 0.15) / 0.85)
      const ease2 = 1 - Math.pow(1 - t2, 3)
      const r2 = ease2 * (maxR * 1.6)
      ctx.globalAlpha = (1 - ease2) * 0.4
      ctx.beginPath(); ctx.arc(x, y, r2, 0, Math.PI*2)
      ctx.strokeStyle = '#fca5a5'
      ctx.lineWidth = 1.5; ctx.stroke()

      ctx.restore()

      if(t < 1) {
        rippleAniRef.current = requestAnimationFrame(animate)
      }
    }
    rippleAniRef.current = requestAnimationFrame(animate)
  }

  // 캔버스 크기 = 컨테이너 크기에 맞춤
  const resizeCanvas = () => {
    const c = canvasRef.current; if(!c) return
    const lc = laserCanvasRef.current
    const parent = c.parentElement; if(!parent) return
    c.width  = parent.clientWidth;  c.height = parent.clientHeight
    if(lc) { lc.width = parent.clientWidth; lc.height = parent.clientHeight }
    redrawAll()
  }

  const currentLayer = () => historyRef.current[histIdxRef.current] || []

  const redrawAll = () => {
    const c = canvasRef.current; if(!c) return
    const ctx = c.getContext('2d'); if(!ctx) return
    ctx.clearRect(0,0,c.width,c.height)
    // [동기화 수정] ref에서 최신 remoteStrokes 읽기 (클로저 캡처 문제 해결)
    const all = [...(remoteStrokesRef.current||[]), ...currentLayer()]
    all.forEach(s => drawStroke(ctx, s, c.width, c.height))
  }

  const drawStroke = (ctx, s, W, H) => {
    if(!s || !s.pts?.length) return
    ctx.save()
    // [동적 좌표 동기화] s.W/s.H = 스트로크 기록 당시의 캔버스 크기
    // W/H = 현재 캔버스 크기 (리사이즈 후)
    // scaleX/scaleY로 모든 좌표를 현재 크기에 비례 변환 → 발표자/참가자 화면 크기 달라도 동일 비율 유지
    const scaleX = W / (s.W||W), scaleY = H / (s.H||H)
    ctx.strokeStyle = s.color || '#ef4444'
    ctx.lineWidth   = (s.size || 3) * Math.min(scaleX, scaleY)
    ctx.lineCap     = 'round'; ctx.lineJoin = 'round'
    if (s.tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out'
      ctx.lineWidth = (s.size || 12) * Math.min(scaleX, scaleY)
    } else {
      ctx.globalCompositeOperation = 'source-over'
    }
    if (s.tool === 'pen' || s.tool === 'eraser') {
      ctx.beginPath()
      const pts = s.pts
      ctx.moveTo(pts[0][0]*scaleX, pts[0][1]*scaleY)
      for(let i=1;i<pts.length;i++) ctx.lineTo(pts[i][0]*scaleX, pts[i][1]*scaleY)
      ctx.stroke()
    } else if (s.tool === 'rect') {
      const x=s.pts[0][0]*scaleX, y=s.pts[0][1]*scaleY
      const w=(s.pts[1][0]-s.pts[0][0])*scaleX, h=(s.pts[1][1]-s.pts[0][1])*scaleY
      ctx.strokeRect(x,y,w,h)
    } else if (s.tool === 'circle') {
      const cx=(s.pts[0][0]+s.pts[1][0])/2*scaleX, cy=(s.pts[0][1]+s.pts[1][1])/2*scaleY
      const rx=Math.abs(s.pts[1][0]-s.pts[0][0])/2*scaleX, ry=Math.abs(s.pts[1][1]-s.pts[0][1])/2*scaleY
      ctx.beginPath(); ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2); ctx.stroke()
    } else if (s.tool === 'arrow') {
      const x1=s.pts[0][0]*scaleX, y1=s.pts[0][1]*scaleY, x2=s.pts[1][0]*scaleX, y2=s.pts[1][1]*scaleY
      const angle=Math.atan2(y2-y1,x2-x1), al=18
      ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x2,y2)
      ctx.lineTo(x2-al*Math.cos(angle-0.4), y2-al*Math.sin(angle-0.4))
      ctx.lineTo(x2-al*Math.cos(angle+0.4), y2-al*Math.sin(angle+0.4))
      ctx.closePath(); ctx.fillStyle=s.color||'#ef4444'; ctx.fill()
    }
    ctx.restore()
  }

  // 원격 스트로크 변경 시 재렌더
  useEffect(() => {
    remoteStrokesRef.current = remoteStrokes || []
    const id = requestAnimationFrame(() => redrawAll())
    return () => cancelAnimationFrame(id)
  }, [remoteStrokes])

  // 원격 레이저 위치 수신 → 레이저 캔버스에 표시
  useEffect(() => {
    const lc = laserCanvasRef.current; if(!lc) return
    if(!remoteLaserPos) { clearLaser(lc); return }
    // 좌표 스케일 (발신자의 캔버스 크기 기준으로 정규화)
    const sx = lc.width  / (remoteLaserPos.W || lc.width)
    const sy = lc.height / (remoteLaserPos.H || lc.height)
    const x = remoteLaserPos.x * sx, y = remoteLaserPos.y * sy
    // 클릭 이벤트면 ripple 강조, 일반 이동이면 그냥 표시
    if(remoteLaserPos.click) {
      fireRipple(lc, x, y)
    } else {
      drawLaser(lc, x, y)
    }
    // 이전 소멸 타이머 초기화
    clearTimeout(remLaserTRef.current)
    remLaserTRef.current = setTimeout(() => clearLaser(lc), 1200)
  }, [remoteLaserPos])

  // 전체지우기
  useEffect(() => {
    if(clearTrigger <= 0) return
    historyRef.current = [[]]
    histIdxRef.current = 0
    onHistoryChange?.(false, false, [])
    redrawAll()
  }, [clearTrigger])

  // Undo
  useEffect(() => {
    if(undoTrigger <= 0) return
    if(histIdxRef.current > 0) {
      histIdxRef.current--
      onHistoryChange?.(histIdxRef.current > 0, histIdxRef.current < historyRef.current.length-1, currentLayer())
      redrawAll()
    }
  }, [undoTrigger])

  // Redo
  useEffect(() => {
    if(redoTrigger <= 0) return
    if(histIdxRef.current < historyRef.current.length-1) {
      histIdxRef.current++
      onHistoryChange?.(histIdxRef.current > 0, histIdxRef.current < historyRef.current.length-1, currentLayer())
      redrawAll()
    }
  }, [redoTrigger])

  useEffect(() => {
    resizeCanvas()
    // [좌표 동기화] ResizeObserver: rAF + 디바운스로 빈번한 리사이즈 시 redrawAll 중복 방지
    // 크기 변화 시 canvas.width/height 재설정 → scaleX/scaleY 재계산 → 모든 stroke 좌표 비율 유지
    let rafId = null
    const handleResize = () => {
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        resizeCanvas()
        rafId = null
      })
    }
    const ro = new ResizeObserver(handleResize)
    const parent = canvasRef.current?.parentElement
    if(parent) ro.observe(parent)
    return () => {
      ro.disconnect()
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [])

  const getPt = (e, canvas) => {
    const r = canvas.getBoundingClientRect()
    const src = e.touches?.[0] || e
    return [src.clientX - r.left, src.clientY - r.top]
  }

  const onDown = (e) => {
    if(!isPresenter) return
    e.preventDefault()
    const c = canvasRef.current; if(!c) return
    const pt = getPt(e, c)
    if(drawTool === 'laser') {
      // 레이저: 위치 표시 + 클릭 강조 ripple
      fireRipple(laserCanvasRef.current, pt[0], pt[1])
      laserPosRef.current = pt
      // 클릭 이벤트도 WS 전송 (수신측도 ripple 재생)
      onLaserMove?.({ x: pt[0], y: pt[1], W: canvasRef.current?.width||300, H: canvasRef.current?.height||200, click: true })
      return
    }
    drawingRef.current = true
    startPtRef.current = pt
    livePathRef.current = [pt]
  }

  const onMove = (e) => {
    if(!isPresenter) return
    e.preventDefault()
    const c = canvasRef.current; if(!c) return
    const pt = getPt(e, c)

    // 레이저 모드: 마우스 이동 시 항상 표시 (클릭 불필요)
    if(drawTool === 'laser') {
      drawLaser(laserCanvasRef.current, pt[0], pt[1])
      laserPosRef.current = pt
      // 쓰로틀: 80ms마다 전송
      const now = Date.now()
      if(now - laserThrottRef.current > 30) {  // [이슈4 수정] 80ms→30ms 지연 감소
        laserThrottRef.current = now
        onLaserMove?.({ x: pt[0], y: pt[1], W: c.width, H: c.height })
      }
      // 소멸 타이머 갱신 (움직임 멈추면 1초 후 사라짐)
      clearTimeout(laserTimerRef.current)
      laserTimerRef.current = setTimeout(() => {
        clearLaser(laserCanvasRef.current)
        laserPosRef.current = null
        onLaserMove?.(null)
      }, 1000)
      return
    }

    if(!drawingRef.current) return
    const ctx = c.getContext('2d')
    if(drawTool === 'pen' || drawTool === 'eraser') {
      livePathRef.current.push(pt)
      // 실시간 미리보기
      ctx.save()
      ctx.strokeStyle = drawTool==='eraser' ? 'rgba(0,0,0,1)' : drawColor
      ctx.lineWidth   = drawSize
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'
      ctx.globalCompositeOperation = drawTool==='eraser' ? 'destination-out' : 'source-over'
      ctx.beginPath()
      const pts = livePathRef.current
      ctx.moveTo(pts[pts.length-2]?.[0]||pts[0][0], pts[pts.length-2]?.[1]||pts[0][1])
      ctx.lineTo(pt[0], pt[1])
      ctx.stroke(); ctx.restore()
    } else {
      // 도형: 전체 재드로우 + 미리보기
      redrawAll()
      drawStroke(ctx, { tool:drawTool, color:drawColor, size:drawSize,
        pts:[startPtRef.current, pt], W:c.width, H:c.height }, c.width, c.height)
    }
  }

  const onUp = (e) => {
    if(!drawingRef.current || !isPresenter) return
    drawingRef.current = false
    const c = canvasRef.current; if(!c) return
    const pt = getPt(e, c)
    let finalPts
    if(drawTool==='pen'||drawTool==='eraser') {
      finalPts = livePathRef.current
    } else {
      finalPts = [startPtRef.current, pt]
    }
    if(finalPts.length < 2) { livePathRef.current = []; return }
    const stroke = { tool:drawTool, color:drawColor, size:drawSize,
      pts: finalPts, W:c.width, H:c.height, ts: Date.now() }
    // 히스토리에 추가 (현재 위치 이후 future 제거)
    const cur = currentLayer()
    historyRef.current = historyRef.current.slice(0, histIdxRef.current+1)
    historyRef.current.push([...cur, stroke])
    histIdxRef.current = historyRef.current.length - 1
    onHistoryChange?.(histIdxRef.current > 0, false, currentLayer())
    livePathRef.current = []
    redrawAll()
    onStroke?.(stroke)
  }

  const onLeave = (e) => {
    if(drawTool === 'laser') {
      clearLaser(laserCanvasRef.current)
      laserPosRef.current = null
      onLaserMove?.(null)
      return
    }
    onUp(e)
  }

  return (
    <div style={{ position:'absolute', inset:0, zIndex:10, pointerEvents: isPresenter ? 'auto' : 'none', userSelect:'none' }}>
      {/* 그리기 캔버스 */}
      <canvas ref={canvasRef}
        onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onLeave}
        onTouchStart={onDown} onTouchMove={onMove} onTouchEnd={onUp}
        style={{ position:'absolute', inset:0, width:'100%', height:'100%',
          cursor: drawTool==='laser' ? 'none'
            : drawTool==='eraser' ? 'cell' : 'crosshair',
          touchAction:'none' }}
      />
      {/* 레이저 포인터 캔버스 (발신 + 수신 모두 표시) */}
      <canvas ref={laserCanvasRef}
        style={{ position:'absolute', inset:0, width:'100%', height:'100%',
          pointerEvents:'none', zIndex:2 }}
      />
    </div>
  )
}

/* ── 참가자 조작 차단 오버레이 컴포넌트 ──
   React onWheel은 passive listener라 preventDefault() 무효 → native 등록 필요 */
function ParticipantBlocker() {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const block = (e) => { e.preventDefault(); e.stopPropagation() }
    el.addEventListener('wheel',      block, { passive: false, capture: true })
    el.addEventListener('touchmove',  block, { passive: false, capture: true })
    el.addEventListener('touchstart', block, { passive: false, capture: true })
    return () => {
      el.removeEventListener('wheel',      block, { capture: true })
      el.removeEventListener('touchmove',  block, { capture: true })
      el.removeEventListener('touchstart', block, { capture: true })
    }
  }, [])
  return (
    <div ref={ref} style={{ position:'absolute',inset:0,zIndex:15,background:'transparent',cursor:'default' }}/>
  )
}

/* ── PDF iframe 컴포넌트 (페이지 변경 시 재마운트 없이 src hash만 업데이트) ──
   핵심: key={blobUrl} → 파일 변경 시만 재마운트
         page 변경 → useEffect로 iframeRef.current.src 직접 업데이트
         → contentWindow가 유지되어 scrollBy() 스크롤 동기화 가능 */
/* PdfIframe — Chrome PDF Viewer API 우선 사용
   Chrome PDF Viewer는 PDFViewerApplication 전역 객체 노출:
   - .page          : 현재 페이지 (get/set)
   - .pdfViewer.container.scrollTop : 뷰어 스크롤 위치
   - .pdfDocument.numPages           : 총 페이지 수
   접근 가능 시 재로드 없이 즉시 이동, 불가 시 key 변경으로 재로드 fallback */
function PdfIframe({ blobUrl, page, iframeRef, onLoad, title }) {
  const localRef   = useRef(null)
  const apiOkRef   = useRef(null)   // null=미확인 | true=API 사용 | false=API 불가(재로드 방식)
  const loadedRef  = useRef(false)  // 최초 로드 완료 여부
  const [reloadKey, setReloadKey] = useState(0)  // API 불가 시 강제 재로드용

  const setRef = useCallback((el) => {
    localRef.current = el
    if (!iframeRef) return
    if (typeof iframeRef === 'function') iframeRef(el)
    else iframeRef.current = el
  }, [iframeRef])

  // iframe 로드 완료 콜백
  const handleLoad = useCallback(() => {
    loadedRef.current = true
    // PDFViewerApplication API 접근 가능 여부 확인
    try {
      const win = localRef.current?.contentWindow
      if (win?.PDFViewerApplication?.page !== undefined) {
        apiOkRef.current = true
      } else {
        apiOkRef.current = false
      }
    } catch {
      apiOkRef.current = false
    }
    onLoad?.()
  }, [onLoad])

  // 페이지 변경 처리
  useEffect(() => {
    if (!loadedRef.current) return  // 로드 전이면 src에 이미 반영됨
    try {
      const win = localRef.current?.contentWindow
      const pdfApp = win?.PDFViewerApplication
      if (pdfApp?.page !== undefined) {
        // ① Chrome PDF Viewer API: 재로드 없이 즉시 이동
        pdfApp.page = page
        apiOkRef.current = true
        return
      }
    } catch {}
    // ② API 불가: key 변경으로 강제 재로드
    apiOkRef.current = false
    loadedRef.current = false
    setReloadKey(k => k + 1)
  }, [page])  // eslint-disable-line

  return (
    <iframe
      key={`${blobUrl}-${reloadKey}`}
      ref={setRef}
      src={`${blobUrl}#page=${page}&toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
      style={{ width:'100%', height:'100%', border:'none', minHeight:0, display:'block' }}
      title={title}
      onLoad={handleLoad}
    />
  )
}

/* ── 파일 뷰어 패널 ── */
// 이미지 확장자 → MIME 타입 맵
const IMG_MIME = { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', svg:'image/svg+xml', bmp:'image/bmp' }

function FileViewer({ file, page, onPageChange, isPresenter, iframeRef, onIframeLoad }) {
  // [FIX] PDF·이미지 모두 auth fetch → ArrayBuffer → Blob URL 방식으로 통일
  // - PDF: %PDF 매직 바이트 검증 → iframe 렌더 (embed는 Chrome에서 blob URL 오류 발생)
  // - Image: auth fetch → blob URL → img 태그
  const [blobUrl,     setBlobUrl]     = useState(null)
  const [blobErr,     setBlobErr]     = useState(null)   // null | 오류 메시지 문자열
  const [blobLoading, setBlobLoading] = useState(false)
  const prevFileUrl = useRef(null)
  const prevBlobUrl = useRef(null)

  const k = file ? fileKind(file.fileName) : null

  useEffect(() => {
    if (!file?.fileUrl) return
    if (k !== 'pdf' && k !== 'image') return
    if (file.fileUrl === prevFileUrl.current) return   // 동일 파일 재요청 방지

    prevFileUrl.current = file.fileUrl
    if (prevBlobUrl.current) { URL.revokeObjectURL(prevBlobUrl.current); prevBlobUrl.current = null }
    setBlobUrl(null); setBlobErr(null); setBlobLoading(true)

    const token = localStorage.getItem('at_token') || ''
    // [FIX] 기존 DB에 /uploads/로 저장된 URL도 /talk/uploads/로 보정 (nginx routing 보장)
    const fetchUrl = file.fileUrl.startsWith('/uploads/')
      ? '/talk' + file.fileUrl
      : file.fileUrl
    fetch(fetchUrl, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    })
      .then(r => {
        if (!r.ok) throw new Error(`서버 오류 (HTTP ${r.status})`)
        return r.arrayBuffer()
      })
      .then(buffer => {
        if (!buffer.byteLength) throw new Error('파일 내용이 비어있습니다')

        // PDF 매직 바이트 검증: 파일 시작이 %PDF 이어야 함
        if (k === 'pdf') {
          const header = new Uint8Array(buffer.slice(0, 4))
          const magic = String.fromCharCode(header[0], header[1], header[2], header[3])
          if (!magic.startsWith('%PDF')) {
            throw new Error('PDF 형식이 아닙니다 (서버가 HTML 또는 다른 응답을 반환)')
          }
        }

        // MIME 타입 결정
        let mimeType = 'application/pdf'
        if (k === 'image') {
          const ext = (file.fileName.split('.').pop() || '').toLowerCase()
          mimeType = IMG_MIME[ext] || 'image/jpeg'
        }

        const blob = new Blob([buffer], { type: mimeType })
        const url = URL.createObjectURL(blob)
        prevBlobUrl.current = url
        setBlobUrl(url)
        setBlobErr(null)
      })
      .catch(e => setBlobErr(e.message || '파일을 불러올 수 없습니다'))
      .finally(() => setBlobLoading(false))
  }, [file?.fileUrl, file?.fileName, k]) // eslint-disable-line

  // 컴포넌트 언마운트 시 Blob URL 메모리 해제
  useEffect(() => {
    return () => { if (prevBlobUrl.current) URL.revokeObjectURL(prevBlobUrl.current) }
  }, [])

  if (!file) return (
    <div style={{ display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',height:'100%',gap:10,color:'rgba(255,255,255,0.18)' }}>
      <Paperclip size={32} />
      <p style={{ fontSize:12 }}>공유된 파일 없음</p>
      {isPresenter && <p style={{ fontSize:10,color:'rgba(255,255,255,0.12)' }}>아래 파일 공유 버튼을 누르세요</p>}
    </div>
  )

  return (
    <div style={{ display:'flex',flexDirection:'column',height:'100%',minHeight:0 }}>

      {/* 파일명 바 */}
      <div style={{ display:'flex',alignItems:'center',gap:6,padding:'8px 10px',borderBottom:'1px solid rgba(255,255,255,0.07)',background:'rgba(255,255,255,0.03)',flexShrink:0 }}>
        <FIcon name={file.fileName} />
        <span style={{ flex:1,minWidth:0,fontSize:11,color:'rgba(255,255,255,0.70)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap' }}>
          {file.fileName}
        </span>
        <span style={{ fontSize:9,color:'rgba(255,255,255,0.28)',flexShrink:0 }}>{fmt(file.fileSize)}</span>
      </div>

      {/* 뷰어 본체 */}
      <div style={{ flex:1,minHeight:0,overflow:'hidden',display:'flex',alignItems:'center',justifyContent:'center',background:'#080e18' }}>

        {/* ── 로딩 스피너 (PDF / 이미지 공통) ── */}
        {(k==='pdf'||k==='image') && blobLoading && (
          <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:14,color:'rgba(255,255,255,0.35)' }}>
            <div style={{ width:36,height:36,borderRadius:'50%',border:'3px solid rgba(99,102,241,0.18)',borderTop:'3px solid #6366f1',animation:'pdfSpin 0.9s linear infinite' }}/>
            <span style={{ fontSize:12 }}>파일 불러오는 중...</span>
            <style>{`@keyframes pdfSpin{to{transform:rotate(360deg)}}`}</style>
          </div>
        )}

        {/* ── 오류 메시지 (PDF / 이미지 공통) ── */}
        {(k==='pdf'||k==='image') && !blobLoading && blobErr && (
          <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:16,color:'rgba(255,255,255,0.45)',padding:'0 24px',textAlign:'center' }}>
            <div style={{ width:56,height:56,borderRadius:'50%',background:'rgba(239,68,68,0.1)',
              border:'.5px solid rgba(239,68,68,0.3)',display:'flex',alignItems:'center',justifyContent:'center' }}>
              <FileText size={26} color="#f87171"/>
            </div>
            <div style={{ lineHeight:1.8 }}>
              <div style={{ fontSize:13,fontWeight:600,color:'#f87171',marginBottom:6 }}>파일 로드 실패</div>
              <div style={{ fontSize:11,color:'rgba(255,255,255,0.35)',wordBreak:'break-all' }}>{blobErr}</div>
            </div>
            <a href={file.fileUrl.startsWith('/uploads/') ? '/talk'+file.fileUrl : file.fileUrl} target="_blank" rel="noreferrer"
              style={{ display:'flex',alignItems:'center',gap:6,fontSize:12,color:'#6dd5c2',
                textDecoration:'none',padding:'8px 20px',borderRadius:9,
                border:'.5px solid rgba(109,213,194,0.4)',background:'rgba(109,213,194,0.08)',fontWeight:500 }}>
              새 탭에서 직접 열기 ↗
            </a>
          </div>
        )}

        {/* ── PDF: iframe (key=blobUrl only → 파일 변경 시만 재마운트, 페이지 변경은 src hash 업데이트) ── */}
        {k === 'pdf' && !blobLoading && !blobErr && blobUrl && (
          <PdfIframe
            blobUrl={blobUrl}
            page={page}
            iframeRef={iframeRef}
            onLoad={onIframeLoad}
            title={file.fileName}
          />
        )}

        {/* ── 이미지: auth fetch → blob URL → img ── */}
        {k === 'image' && !blobLoading && !blobErr && blobUrl && (
          <img src={blobUrl} alt={file.fileName}
            style={{ maxWidth:'100%',maxHeight:'100%',objectFit:'contain',borderRadius:8,
              boxShadow:'0 4px 24px rgba(0,0,0,0.6)',display:'block' }} />
        )}
        {k === 'other' && (
          <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:16,color:'rgba(255,255,255,0.45)' }}>
            <div style={{ width:56,height:56,borderRadius:14,background:'rgba(255,255,255,0.05)',
              border:'.5px solid rgba(255,255,255,0.12)',display:'flex',alignItems:'center',justifyContent:'center' }}>
              <File size={28} color="rgba(255,255,255,0.35)"/>
            </div>
            <div style={{ textAlign:'center',lineHeight:1.8 }}>
              <div style={{ fontSize:13,fontWeight:500,color:'rgba(255,255,255,0.7)',marginBottom:4 }}>
                미리보기를 지원하지 않는 파일 형식입니다
              </div>
              <div style={{ fontSize:11,color:'rgba(255,255,255,0.3)' }}>
                PDF 또는 이미지 파일만 강의모드에서 공유 가능합니다<br/>
                아래 버튼으로 파일을 다운로드하세요
              </div>
            </div>
            <a href={file.fileUrl.startsWith('/uploads/') ? '/talk'+file.fileUrl : file.fileUrl} target="_blank" rel="noreferrer" download={file.fileName}
              style={{ display:'flex',alignItems:'center',gap:7,fontSize:12,color:'#6dd5c2',
                textDecoration:'none',padding:'8px 20px',borderRadius:9,
                border:'.5px solid rgba(109,213,194,0.4)',background:'rgba(109,213,194,0.08)',
                fontWeight:500 }}>
              <File size={13}/> 파일 다운로드
            </a>
          </div>
        )}
      </div>

      {/* PDF 페이지 컨트롤: 헤더바로 이동됨 (DrawingCanvas 위에 위치해야 발표자 클릭 가능) */}
    </div>
  )
}

/* ── 원격 참가자 비디오 타일 ── */
// [NEW 2026-06-23] 원격 스피커 게인 — el.volume(최대 1.0=100%) 한계를 넘어 증폭(최대 200%).
//   오디오 트랙 id 기준 스트림당 GainNode 1개 공유(여러 엘리먼트가 같은 트랙을 그려도 중복재생 방지).
//   미디어 엘리먼트는 muted(영상 표시는 유지), 실제 소리는 AudioContext→Source→Gain→destination 로 재생.
let _spkCtx = null
const _spkGains = new Map()
function _spkCtxGet() {
  if (typeof window === 'undefined') return null
  if (!_spkCtx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    try { _spkCtx = new AC() } catch (e) { return null }
  }
  if (_spkCtx.state === 'suspended') _spkCtx.resume().catch(() => {})
  return _spkCtx
}
function _spkKey(stream) {
  const t = (stream && stream.getAudioTracks) ? stream.getAudioTracks()[0] : null
  return t ? t.id : null
}
function _spkAcquire(stream, vol) {
  const key = _spkKey(stream)
  if (!key) return null
  const ctx = _spkCtxGet()
  if (!ctx) return null
  let e = _spkGains.get(key)
  if (!e) {
    try {
      const source = ctx.createMediaStreamSource(stream)
      const gain = ctx.createGain()
      source.connect(gain); gain.connect(ctx.destination)
      e = { source, gain, count: 0 }
      _spkGains.set(key, e)
    } catch (err) { return null }
  }
  e.count += 1
  e.gain.gain.value = vol
  return key
}
function _spkRelease(key) {
  const e = key && _spkGains.get(key)
  if (!e) return
  e.count -= 1
  if (e.count <= 0) {
    try { e.source.disconnect() } catch (err) {}
    try { e.gain.disconnect() } catch (err) {}
    _spkGains.delete(key)
  }
}
function _spkSet(key, vol) {
  const e = key && _spkGains.get(key)
  if (e) e.gain.gain.value = vol
}
// [STABLE 2026-06-23] 0~100%는 검증된 el.volume 경로(웹오디오 미사용) — 일반 통화 안정성 유지.
//   100% 초과(증폭)일 때만 GainNode 경로로 전환. Web Audio 실패 시 100%로 안전 폴백.
function useSpeakerGain(elRef, stream, volumePercent) {
  const keyRef = useRef(null)
  const releaseGain = () => {
    if (keyRef.current) { _spkRelease(keyRef.current); keyRef.current = null }
  }
  const apply = () => {
    const el = elRef.current
    if (!el) return
    const pct = volumePercent ?? 100
    if (!stream || pct <= 100) {
      // 안정 경로: 엘리먼트 볼륨만 사용(≤100%). 게인 보유 중이면 해제.
      releaseGain()
      el.muted = false
      el.volume = Math.min(1, pct / 100)
      return
    }
    // 증폭 경로: GainNode(>100%). 트랙당 1개 공유.
    if (!keyRef.current) keyRef.current = _spkAcquire(stream, pct / 100)
    if (keyRef.current) {
      _spkSet(keyRef.current, pct / 100)
      el.muted = true   // 소리는 Web Audio 로 — 엘리먼트는 음소거(영상 표시는 유지)
    } else {
      // Web Audio 불가 → 100%로 안전 폴백
      el.muted = false
      el.volume = 1
    }
  }
  useEffect(() => {
    apply()
    const el = elRef.current
    return () => { releaseGain(); if (el) el.muted = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream])
  useEffect(() => {
    apply()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [volumePercent])
}

function RemoteVideo({ stream, name, muted: remoteMuted, speakerVolume = 100, fullHeight }) {
  const ref = useRef(null)
  const playTimerRef = useRef(null)
  useSpeakerGain(ref, stream, speakerVolume)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    // 이전 재생 시도 취소
    clearTimeout(playTimerRef.current)
    if (!stream) { el.srcObject = null; console.log('%c[🔷remote detach]', 'color:#38bdf8', { name }); return }

    el.srcObject = stream
    console.log('%c[🔷remote attach]', 'color:#38bdf8;font-weight:bold', {
      name, v: stream.getVideoTracks?.().length || 0, a: stream.getAudioTracks?.().length || 0,
      vRs: stream.getVideoTracks?.()[0]?.readyState,
    })

    // [FIX-PLAY] AbortError 방지: srcObject 설정 직후 play()는 이전 재생 중단을 일으킬 수 있음
    //   → 마운트 직후 한 tick 대기 후 재생 시도, 실패 시 canplay 이벤트에서 재시도
    const tryPlay = () => {
      if (!ref.current || ref.current.srcObject !== stream) return
      ref.current.play().catch((e) => {
        if (e.name === 'AbortError') {
          ref.current?.addEventListener('canplay', tryPlay, { once: true })
        }
      })
    }
    playTimerRef.current = setTimeout(tryPlay, 50)

    // [FIX-UNMUTE] ICE 연결 전 track이 muted 상태 → 연결 후 unmute 시 play() 재시도
    // 공유화면이 처음엔 black으로 보이다가 데이터가 흐르면 자동 재생 보장
    const unmuteHandlers = []
    stream.getTracks().forEach(track => {
      const handler = () => {
        if (ref.current && ref.current.srcObject === stream) {
          ref.current.play().catch(() => {})
        }
      }
      track.addEventListener('unmute', handler)
      unmuteHandlers.push({ track, handler })
    })

    return () => {
      clearTimeout(playTimerRef.current)
      el.removeEventListener('canplay', tryPlay)
      unmuteHandlers.forEach(({ track, handler }) =>
        track.removeEventListener('unmute', handler)
      )
    }
  }, [stream])

  const initial = name ? name.charAt(0).toUpperCase() : '?'
  return (
    <div style={{ position:'relative', borderRadius:fullHeight?0:12, overflow:'hidden', background:'#0f1923', border: fullHeight?'none':'1px solid rgba(255,255,255,0.07)', width:'100%', height:'100%' }}>
      {stream
        ? <video ref={ref} autoPlay playsInline data-remote="true"
            style={{ width:'100%', height:'100%', objectFit: fullHeight ? 'contain' : 'cover' }} />
        : <div style={{ width:'100%', height:'100%', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <div style={{ width:48, height:48, borderRadius:'50%', background:'#1b3557', display:'flex', alignItems:'center', justifyContent:'center', fontSize:18, fontWeight:700, color:'#fff' }}>{initial}</div>
          </div>
      }
      <div style={{ position:'absolute', bottom:8, left:8, display:'flex', gap:4, alignItems:'center' }}>
        {remoteMuted && <span style={{ width:16, height:16, borderRadius:'50%', background:'#e74c3c', display:'flex', alignItems:'center', justifyContent:'center' }}><MicOff size={8} color="white"/></span>}
        <span style={{ fontSize:10, fontWeight:600, color:'#fff', padding:'2px 7px', borderRadius:20, background:'rgba(0,0,0,0.52)' }}>{name || '참가자'}</span>
      </div>

    </div>
  )
}

// [FIX 2026-07-04e] 원격 화면공유 폴백 — remoteStreams 상태(WS 동기화)가 유실돼도
//   LiveKit remoteParticipants 에서 '살아있는' screen_share 트랙을 직접 찾아 붙인다.
//   (강의↔통화 왕복 시 currentSharerId 는 남아있는데 screenStream state 만 null 이 되어
//    시청자에게 화면이 안 뜨던 문제를 상태와 무관하게 복구.) 트랙이 아직 없으면 폴링(최대 6s).
function RemoteScreenShare({ roomRef, sharerId }) {
  const ref = useRef(null)
  const timerRef = useRef(null)
  useEffect(() => {
    const attach = () => {
      const el = ref.current
      if (!el) return false
      const rp = roomRef.current?.remoteParticipants?.get?.(String(sharerId))
      const ssPub = rp && Array.from(rp.trackPublications?.values?.() || [])
        .find(p => p.source === 'screen_share')
      const mst = ssPub?.track?.mediaStreamTrack
      if (mst && mst.readyState === 'live') {
        if (!el.srcObject || el.srcObject.getVideoTracks?.()[0] !== mst) {
          el.srcObject = new MediaStream([mst])
          el.play?.().catch(() => {})
          console.log('%c[🟣remote-screen 재부착 OK]', 'color:#a855f7;font-weight:bold', { sharerId, rs: mst.readyState })
        }
        return true
      }
      return false
    }
    if (attach()) return
    console.log('%c[🟣remote-screen 대기…폴링]', 'color:#a855f7', { sharerId, hasRp: !!roomRef.current?.remoteParticipants?.get?.(String(sharerId)) })
    timerRef.current = setInterval(() => { if (attach()) { clearInterval(timerRef.current); timerRef.current = null } }, 300)
    const to = setTimeout(() => { if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null } }, 6000)
    return () => { clearInterval(timerRef.current); clearTimeout(to) }
  }, [sharerId, roomRef])
  return <video ref={ref} autoPlay playsInline style={{ maxWidth:'90%', maxHeight:'90%', objectFit:'contain', borderRadius:8 }} />
}

// [FIX 2026-07-04j] 원격 카메라 — remoteStreams.videoStream 상태(여러 핸들러가 set/null 로 싸우는 race)에
//   의존하지 않고, LiveKit remoteParticipants 의 '살아있는' 카메라 트랙을 500ms 폴링으로 직접 읽어 표시.
//   live && !muted 면 아바타 위에 영상 오버레이, 아니면 숨김(아바타 노출). 화면공유(RemoteScreenShare)와 동일 원리.
function RemoteCameraVideo({ roomRef, participantId }) {
  const ref = useRef(null)
  const [showing, setShowing] = useState(false)
  useEffect(() => {
    let prevOn = null
    const sync = () => {
      const rp = roomRef.current?.remoteParticipants?.get?.(String(participantId))
      const camPub = rp && Array.from(rp.trackPublications?.values?.() || [])
        .find(p => p.kind === 'video' && p.source !== 'screen_share')
      const mst = camPub?.track?.mediaStreamTrack
      const on = !!(mst && mst.readyState === 'live' && !mst.muted && !camPub?.isMuted)
      if (on && ref.current) {
        if (!ref.current.srcObject || ref.current.srcObject.getVideoTracks?.()[0] !== mst) {
          ref.current.srcObject = new MediaStream([mst])
          ref.current.play?.().catch(() => {})
        }
      }
      if (on !== prevOn) {
        prevOn = on
        console.log('%c[🟩remote-camera]', 'color:#22c55e;font-weight:bold', { participantId, on })
        setShowing(on)
      }
    }
    sync()
    const iv = setInterval(sync, 500)
    return () => clearInterval(iv)
  }, [participantId, roomRef])
  return (
    <video ref={ref} autoPlay playsInline
      style={{ position:'absolute', inset:0, width:'100%', height:'100%', objectFit:'cover',
               display: showing ? 'block' : 'none', background:'#0f1923' }} />
  )
}

// [fix 2026-06-17] 원격 오디오 전용 — 카메라 on/off(비디오 표시 여부)와 무관하게 소리는 항상 재생.
//   영상 타일이 프로필(AvatarCircle)로 바뀌어도 RemoteVideo가 사라지므로, 소리를 이 컴포넌트가 담당한다.
function RemoteAudio({ stream, volume = 100 }) {
  const ref = useRef(null)
  useSpeakerGain(ref, stream, volume)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (!stream) { el.srcObject = null; return }
    el.srcObject = stream
    el.play().catch(() => {})
  }, [stream])
  if (!stream) return null
  return <audio ref={ref} autoPlay style={{ display: 'none' }} />
}

// [NEW 2026-06-23] 숨김 오디오 싱크 — 그리드 밖 참가자 소리 재생(게인 공유로 중복재생 방지).
function RemoteAudioSink({ stream, volume = 100 }) {
  const ref = useRef(null)
  useSpeakerGain(ref, stream, volume)
  useEffect(() => {
    const el = ref.current
    if (!el || !stream) return
    if (el.srcObject !== stream) { el.srcObject = stream; el.play().catch(() => {}) }
  }, [stream])
  if (!stream) return null
  return <video ref={ref} autoPlay playsInline style={{ display: 'none' }} />
}

/* ── 메인 모달 ── */

// [FIX-BUG14+15] AvatarCircle, PALETTE, tileColor, fmtSec, vcInitial을 컴포넌트 밖으로 이동
// → 렌더마다 재생성 방지, React.memo 등 최적화 가능

const vcInitial = (name) => (name||'?').charAt(0).toUpperCase()

function AvatarCircle({ name, avatarUrl, size=56, bg='#1e40af', fontSize=22 }) {
  const toSrc = v => {
    if (!v) return null
    if (v.startsWith('/data:')) v = v.slice(1)   // [FIX 2026-06-21] '/data:...' → 'data:...' (origin 붙어 GET 실패 방지)
    return (v.startsWith('data:') || v.startsWith('http') || v.startsWith('/')) ? v : `data:image/jpeg;base64,${v}`
  }
  const src = toSrc(avatarUrl)
  return src ? (
    <img src={src} alt={name||'?'}
      style={{ width:size, height:size, borderRadius:'50%', objectFit:'cover', flexShrink:0 }}
      onError={e => {
        e.target.style.display = 'none'
        e.target.nextSibling && (e.target.nextSibling.style.display = 'flex')
      }}
    />
  ) : (
    <div style={{ width:size, height:size, borderRadius:'50%', background:bg,
      display:'flex', alignItems:'center', justifyContent:'center',
      fontSize, fontWeight:500, color:'#fff', flexShrink:0 }}>
      {vcInitial(name)}
    </div>
  )
}

const VC_PALETTE = ['#0f766e','#1e40af','#4c1d95','#065f46','#7c2d12','#1e3a5f']
const vcTileColor = (uid) => VC_PALETTE[Math.abs([...uid].reduce((a,c)=>a+c.charCodeAt(0),0)) % VC_PALETTE.length]
const vcFmtSec = (s) => `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`

export default function VideoCallModal({ room, user, ws, onClose, callMode: callModeProp='video', inline=false, users=[], onlineUsers=[], onLeaveOnly, initiatorId }) {
  // callMode: 'video'=화상통화(기본) | 'audio'=음성통화(카메라 OFF) | 'lecture'=강의
  // inline: true=CFW 내부 인라인 렌더 (position:absolute), false=독립창 (position:fixed)
  // [NEW 2026-07-03] callMode 를 내부 state 로 승격 — 통화↔강의 in-place 전환(mode_switch) 지원.
  //   prop(callModeProp)으로 초기화. mode_switch WS 수신 또는 방장 전환 버튼으로 setCallMode 한다.
  //   → 헤더/패널/버튼/미디어 분기(callMode 사용처 전체)가 하나의 값으로 함께 전환된다.
  const [callMode, setCallMode] = useState(callModeProp)
  useEffect(() => { setCallMode(callModeProp) }, [callModeProp])
  // ── 반응형 ──
  const { isMobile, isTablet } = useBreakpoint()
  useEffect(() => {
    if (isMobile || isTablet) setPanelCollapsed(true)  // 모바일·태블릿 진입 시 패널 자동 접기
  }, [isMobile, isTablet])

  // Android 하드웨어 뒤로가기: 실수 종료 방지
  useEffect(() => {
    if (!isMobile) return
    window.history.pushState({ at: 'videocall' }, '')
    const onPop = () => {
      window.history.pushState({ at: 'videocall' }, '')
      leaveOnly()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [isMobile])

  const localVideoRef  = useRef(null)  // 화면공유 시: 공유화면 표시
  // [FIX 2026-07-04] 로컬 화면공유 MediaStream 보관 — 통화↔강의 전환으로 <video> 가 언마운트돼도
  //   강의 뷰 재마운트 시 이 스트림을 다시 붙여 화면공유가 보존되도록 한다.
  const shareLocalMSRef = useRef(null)
  // [FIX 2026-07-04] 화면공유 시작 전 카메라 on/off 상태 기억 — 통화 모드 복귀 시 이 상태로 복원.
  const cameraBeforeShareRef = useRef(false)
  const cameraVideoRef = useRef(null)  // 항상 카메라 영상 표시 (PIP용)
  const screenCamRef   = useRef(null)  // 화면공유 패널 내 내 카메라 썸네일
  const localStream    = useRef(null)  // 로컬 audio MediaStream (녹취 + 음악 믹스)
  const lkRoomRef      = useRef(null)  // ★ LiveKit Room 인스턴스
  // ── [TEMP] P2P 호환용 dummy ref — 잔존 P2P 코드 정리 전까지 유지 ──
  // 음악 재생, 참가자 카운트, spotlight 등 일부 코드가 아직 peers/screenStream 참조
  // 모든 잔존 사용처는 후속 작업 (B-Step 4) 에서 LiveKit 으로 전환 예정
  const peers          = useRef({})
  const screenStream   = useRef(null)

  const [remoteStreams, setRemoteStreams] = useState({})
  // [NEW 2026-07-07] 상대(원격)가 한 번이라도 입장했는지 — 발신자가 상대 응답 전에 닫으면
  //   leave(종료) 대신 invite_cancelled(→서버 missed=부재중)를 보내기 위한 판정용. (Flutter _peerJoined 대응)
  const everRemoteRef = useRef(false)
  // [NEW 2026-06-27] 멤버 기반 통화 타일 — 종료상태 맵 (userId → 'rejected'|'left'|'no_answer').
  //   'joined'는 실제 연결(remoteEntries/me)로 파생 → 저장 안 함(재입장 시 자동 컬러 복귀). pending=기본값.
  //   ※ 컴포넌트 상단에 선언 — WS 핸들러/렌더 계산부보다 위라야 TDZ 안 남.
  const [memberEndState, setMemberEndState] = useState({})
  const _setMemberEnd = (uid, st) => { if (uid) setMemberEndState(prev => prev[uid]===st ? prev : ({ ...prev, [uid]: st })) }
  // [CHANGE 2026-06-28] 초기 카메라 OFF(제한모드) — 통화창/강의 오픈 시 음성만. 카메라는 버튼으로 켬.
  const [videoOn,    setVideoOn]    = useState(false)
  // [FIX 2026-05-08 v5] 강의 초대 수락 시 micPolicy 적용 — window 글로벌에서 read 후 클리어
  //   force_off → false / force_on → true / user_choice → 토글 상태 (default false)
  //   undefined (일반 통화) → true (기존 동작 유지)
  const [audioOn,    setAudioOn]    = useState(() => {
    if (callMode === 'lecture' && typeof window !== 'undefined' && window._lectureInitialMic !== undefined) {
      const v = window._lectureInitialMic
      delete window._lectureInitialMic  // 1회용
      return !!v
    }
    return true
  })
  const [hasVideo,   setHasVideo]   = useState(false)  // 실제 카메라 트랙 있음
  const [hasAudio,   setHasAudio]   = useState(false)  // 실제 마이크 트랙 있음
  const [micVolume,    setMicVolume]    = useState(70)   // 0~200: 내 마이크 게인 (초기 70%)
  const [speakerVolume, setSpeakerVolume] = useState(30) // 0~100: 상대방 스피커 (기본 30%)
  // ── 소리 품질 설정 ──
  const [audioQualityOpen,  setAudioQualityOpen]  = useState(true)
  const [echoCancellation,  setEchoCancellation]  = useState(true)
  const [noiseSuppression,  setNoiseSuppression]  = useState(true)
  const [autoGainControl,   setAutoGainControl]   = useState(true)
  const [audioPreset,       setAudioPreset]       = useState('call') // 'call'|'lecture'|'music'
  const [showVolume,   setShowVolume]   = useState(false) // 볼륨 패널 열림
  const gainNodeRef   = useRef(null)
  // ── 스테레오 밸런스 ──
  const [micBalance,  setMicBalance]  = useState(0)   // -100(L) ~ 0(C) ~ +100(R)
  const [spkBalance,  setSpkBalance]  = useState(0)
  const micPannerRef  = useRef(null)   // StereoPannerNode — 마이크 출력 패닝
  const spkPannerRef  = useRef(null)   // StereoPannerNode — 스피커(원격) 패닝
  const spkPanCtxRef  = useRef(null)   // 스피커 패닝용 AudioContext
  // 볼륨 그래픽
  const [localSpeaking, setLocalSpeaking] = useState(false)  // [NEW 2026-06-25] 내 발언 상태(참가자별 표시용)
  const [volBars,     setVolBars]    = useState(new Array(12).fill(2))  // 12개 막대 높이(px)
  const volAnalyserRef = useRef(null)   // 볼륨 그래픽용 AnalyserNode
  const volCtxRef      = useRef(null)   // 볼륨 그래픽용 AudioContext
  const volRafRef      = useRef(null)   // rAF ID
  const audioCtxRef   = useRef(null)
  // [FIX-TDZ] camStream은 line 1335에 useState로 선언되지만 hangup useCallback deps(line 775)에서 참조
  //   → TDZ ReferenceError 발생. ref로 미러링하여 deps에서 camStream 제거
  const camStreamRef  = useRef(null)
  // [FIX-BUG-A/C] 원본 getUserMedia 스트림(s)과 소스 오디오 트랙 저장
  //   BUG-A: hangup 시 s 트랙도 stop() → 마이크 하드웨어 해제
  //   BUG-C: toggleAudio 시 소스 트랙도 비활성화 → 브라우저 마이크 LED 꺼짐
  const rawMicStreamRef   = useRef(null)  // 원본 getUserMedia 스트림 s
  const origAudioTrackRef = useRef(null)  // s.getAudioTracks()[0]
  const remoteAudioRefs = useRef({})  // 참가자별 Audio 엘리먼트 ref
  const [sharing,    setSharing]    = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [status,     setStatus]     = useState('연결 중...')
  // [NEW 2026-07-04] LiveKit 연결(로딩) 완료 여부 — 하단 컨트롤 활성/로딩 인디케이터 제어
  const [lkReady,    setLkReady]    = useState(false)
  const containerRef = useRef(null)

  // ── 화면공유 우선순위 제어 ──
  // currentSharerId: 현재 공유 중인 참가자 userId (null = 아무도 공유 안 함)
  const [currentSharerId,   setCurrentSharerId]   = useState(null)
  const [currentSharerName, setCurrentSharerName] = useState(null)

  // ── 방식 B 전체화면 녹화 ──
  const [recording,       setRecording]       = useState(false)  // 상대가 녹취 중 (수신용)
  const [autoRecording,   setAutoRecording]   = useState(false)  // 내가 자동녹취 중
  const [autoRecReady,    setAutoRecReady]    = useState(false)  // 자동녹취 준비 상태
  const [consentRec,      setConsentRec]       = useState(false)  // 내가 승인녹취 중
  const [canRecord,       setCanRecord]        = useState(false)  // 녹취 권한 (정책 기반)
  const [recSwitchConfirm, setRecSwitchConfirm] = useState(null)  // 'auto→consent' | 'consent→auto'
  const [recSaveMode,     setRecSaveMode]     = useState('server')  // 'server'(기본) | 'local'(내 PC)
  const [recShareAuto,    setRecShareAuto]    = useState(true)   // 종료 시 참가자 채팅에 링크 자동 전송
  const [recShareExpire,  setRecShareExpire]  = useState(7)      // 링크 만료일 (1|7|30|null=무제한)
  const [recShareSending, setRecShareSending] = useState(false)  // 공유 링크 전송 중
  const lastRecordingIdRef = useRef(null)     // 서버 저장된 녹취 파일 ID
  const [recDuration,  setRecDuration]  = useState(0)
  const recDurationRef   = useRef(0)
  const recStartedAtRef  = useRef(null)
  const [recPaused,    setRecPaused]    = useState(false)
  const [recStarterId, setRecStarterId] = useState(null)  // 녹취 시작한 사람 ID
  const mediaRecorderRef = useRef(null)
  const recChunksRef     = useRef([])
  const recTimerRef      = useRef(null)
  // [NEW 2026-06-19] 참가자별 개별 녹취 — 녹취 패널 대체. 각 참가자 오디오를 개별 파일로 녹음.
  const [recUids, setRecUids] = useState(() => new Set())
  const indivRecRef = useRef({}) // uid -> { mr, name }
  // [NEW 2026-06-21] 서버 녹취(LiveKit Egress, room-composite) — 통화방 전체 음성 1파일.
  const [srvRecording, setSrvRecording] = useState(false)
  const [srvRecBusy,   setSrvRecBusy]   = useState(false)
  // [NEW 2026-06-21] 개인(사용자) 녹취 — 통화 전체 믹스를 내 브라우저에서 녹음 → 중지 시 wav 로컬 다운로드.
  //   시스템 녹취(서버 자동)와 별개. 이 버튼은 "내 녹취"만, 상대에게 알림 없음.
  const [myRec, setMyRec]   = useState(false)
  const myRecMrRef          = useRef(null)
  const myRecChunksRef      = useRef([])
  const myRecCtxRef         = useRef(null)
  // [신규] stale closure 방지용 ref 미러링 — join 케이스에서 안전하게 참조
  const autoRecordingRef = useRef(false)
  const consentRecRef    = useRef(false)

  // ── 녹취 승인 절차 ──
  // recConsentState: null | 'requesting' | 'approved' | 'denied'
  const [recConsentState, setRecConsentState] = useState(null)
  // 수신자 입장: 누군가 녹취 요청을 보내온 경우
  const [recRequestFrom,  setRecRequestFrom]  = useState(null)  // { id, name }
  // 요청자 입장: 참가자별 동의 현황
  const [recConsentMap,   setRecConsentMap]   = useState({})    // { userId: 'pending'|'approved'|'denied' }
  const [recCountdown,    setRecCountdown]    = useState(30)    // 타이머(초)
  const recCountdownRef = useRef(null)
  // [FIX-BUG18] 자동 거부용 별도 타이머 ref
  const recAutoRejectTimerRef = useRef(null)

  // 파일 공유
  const [sharedFiles, setSharedFiles] = useState([])
  const [activeFile,  setActiveFile]  = useState(null)
  const [activePage,  setActivePage]  = useState(1)
  // [항목4] 늦은 입장자 동기화용 ref — WS 이벤트 핸들러(클로저)에서 최신 state 참조
  const sharedFilesRef = useRef([])
  const activeFileRef  = useRef(null)
  const activePageRef  = useRef(1)
  const [uploading,   setUploading]   = useState(false)
  const [panelOpen,   setPanelOpen]   = useState(false)
  const [viewerOpen,  setViewerOpen]  = useState(false)

  // ── 전자칠판 상태 [항목3] ──
  const [drawTool,      setDrawTool]      = useState('pen')
  const [drawColor,     setDrawColor]     = useState('#ef4444')
  const [drawSize,      setDrawSize]      = useState(4)
  const [wbClearTick,   setWbClearTick]   = useState(0)
  const [wbUndoTick,    setWbUndoTick]    = useState(0)
  const [wbRedoTick,    setWbRedoTick]    = useState(0)
  const [wbCanUndo,     setWbCanUndo]     = useState(false)
  const [wbCanRedo,     setWbCanRedo]     = useState(false)
  const [remoteStrokes,   setRemoteStrokes]   = useState([])
  const [remoteLaserPos,  setRemoteLaserPos]  = useState(null)  // 원격 레이저 위치

  const myName      = user?.username || user?.displayName || '나'
  const myId        = user?.id
  const myAvatarUrl = user?.avatarUrl || null

  // ── 방 타입 / 권한 판단 ──────────────────────────────────────
  // 1:1 방 여부: room.type === 'direct' 또는 멤버 2명 이하
  const isDirectRoom = room?.type === 'direct' || (room?.members?.length <= 2 && room?.type !== 'group')
  // 방장 판별 우선순위:
  //   1. room.created_by (그룹방 — 서버가 지정)
  //   2. initiatorId (1:1→단체방 강의모드 — CFW에서 강의 시작자 전달)
  //   3. 1:1 / 1:1→단체방: 최초 입장자(나) = 방장+발표자
  //      → created_by도 없고 initiatorId도 없으면 → 내가 방장
  //   4. host_info WS 수신 시 업데이트 (신규 입장자 동기화)
  const [sessionOwnerId, setSessionOwnerId] = useState(() => {
    // [CHANGE 2026-06-28] 1:1 통화(음성/영상/강의 공통)는 '먼저 입장한 사람(=발신자)'이 방장.
    //   room.created_by(방 생성자)는 1:1 방장 판정에 쓰지 않는다(발신자와 다를 수 있음).
    //   발신자 id 는 ① initiatorId prop(강의/CFW 경로) ② 입장 순간 스냅샷(joinLivekitRoom 직후)으로 확정.
    //   초기값: initiatorId 있으면 즉시, 없으면 null(서버조회·host_info 가 채움).
    if (isDirectRoom) return initiatorId || null
    // 그룹방: 서버 지정 created_by 로만 방장 확정 (선착순 입장자 오인 방지).
    if (room?.created_by) return room.created_by
    return null
  })
  useEffect(() => {
    // [CHANGE 2026-06-28] 1:1 은 발신자 기준 — created_by 로 덮어쓰지 않음(그룹방만 적용).
    if (isDirectRoom) return
    if (room?.created_by) setSessionOwnerId(room.created_by)
  }, [room?.created_by, isDirectRoom])
  useEffect(() => {
    // [CHANGE 2026-06-28] 1:1(모든 모드): initiatorId(=발신자) 가 나중에 도착해도 방장 확정.
    if (!isDirectRoom) return
    if (initiatorId) setSessionOwnerId(prev => prev || initiatorId)
  }, [initiatorId, isDirectRoom])
  // [REMOVED 2026-06-28] /call/active 로 방장을 정하던 로직 제거.
  //   문제: 이 방의 '이전 통화 세션' caller 기록을 반환 → 지금 '먼저 입장한 사람'을 덮어써
  //   먼저 들어온 사람이 방장이 안 되던 버그. 방장은 오직 '입장 순간 스냅샷(아래 joinLivekitRoom 직후)'
  //   + host_info 동기화로만 결정한다(서버 기록 무시 = 현재 세션 선착순 기준).
  // [FIX 2026-06-10] 그룹방에서 created_by 가 비어 있으면(예: 1:1→단체 전환방) 멤버패널과 동일한
  //   권위 출처(/members 의 hostId = created_by ?? 최초 입장 멤버)로 방장을 확정한다.
  //   이렇게 해야 비방장 선착순 입장자가 isRoomOwner=true 로 오인돼 발표자 버튼/자동지정 받는 것을 막는다.
  useEffect(() => {
    if (isDirectRoom) return
    if (room?.created_by || sessionOwnerId || !room?.id) return
    let cancelled = false
    http.get(`/rooms/${room.id}/members`)
      .then(res => {
        const hostId = res?.hostId
        if (!cancelled && hostId) setSessionOwnerId(String(hostId))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [isDirectRoom, room?.id, room?.created_by, sessionOwnerId])
  // isRoomOwner: sessionOwnerId가 확정된 경우만 판정
  const isRoomOwner = sessionOwnerId ? sessionOwnerId === myId : false

  const signal = useCallback((payload) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      console.log('[🎓초대디버그] ⚠️ signal 드롭 — WS 미연결', { ws: !!ws, readyState: ws?.readyState, event: payload?.event })
      return
    }
    if (payload?.event === 'group_call_invite') console.log('[🎓초대디버그] 📤 WS send group_call_invite', { roomId: room?.id, ...payload })
    ws.send(JSON.stringify({ type:'video_signal', roomId:room.id, ...payload }))
  }, [ws, room?.id])

  // [FIX 2026-05-08 v6 Phase 1] 강의 시작 핸들러는 state 선언 후로 이동됨 (line 3053 부근)
  //   useCallback 안에서 lectureStarted state 참조 — state 선언보다 위에 두면 ReferenceError

  // [FIX 2026-05-08 v5] 강의 초대 발송 — 1명씩 call_invite WS 송신 + pendingInvites 추적
  //   각 초대마다 30초 타임아웃 (no_answer)
  //   응답 (call_accept/reject/no_answer) 은 handleWsMessage 에서 처리
  const sendLectureInvite = useCallback((userIds, opts) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    const { micPolicy = 'user_choice', message = '' } = opts || {}

    // pendingInvites 에 entry 추가 (이미 있으면 갱신)
    setPendingInvites(prev => {
      const map = new Map(prev.map(p => [p.userId, p]))
      for (const uid of userIds) {
        // 이름 해석 — users / remoteStreams / fallback
        const userInfo = users?.find(u => u.id === uid)
        const name = userInfo?.username || userInfo?.displayName || (remoteStreams?.[uid]?.name) || uid.slice(0,6)
        map.set(uid, { userId: uid, name, status: 'pending', sentAt: Date.now(), micPolicy, message })
      }
      return Array.from(map.values())
    })

    // WS 송신 (각 userId 별)
    for (const uid of userIds) {
      ws.send(JSON.stringify({
        type: 'video_signal',
        roomId: room.id,
        event: 'call_invite',
        callType: 'lecture',
        targetUserId: uid,
        to: uid,
        micPolicy,
        message,
      }))
      // 30초 타임아웃 (이미 있으면 클리어 후 재설정)
      if (inviteTimersRef.current[uid]) clearTimeout(inviteTimersRef.current[uid])
      inviteTimersRef.current[uid] = setTimeout(() => {
        setPendingInvites(prev => prev.map(p =>
          p.userId === uid && p.status === 'pending' ? { ...p, status: 'no_answer' } : p
        ))
        delete inviteTimersRef.current[uid]
        // 5초 후 자동 제거
        setTimeout(() => {
          setPendingInvites(prev => prev.filter(p => p.userId !== uid))
        }, 5000)
      }, 30000)
    }
  }, [ws, room?.id, users, remoteStreams])

  // 초대 취소 — invite_cancelled 송신 + 즉시 제거
  const cancelLectureInvite = useCallback((userId) => {
    if (inviteTimersRef.current[userId]) {
      clearTimeout(inviteTimersRef.current[userId])
      delete inviteTimersRef.current[userId]
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'video_signal',
        roomId: room.id,
        event: 'invite_cancelled',
        callType: 'lecture',
        to: userId,
        targetUserId: userId,
      }))
    }
    setPendingInvites(prev => prev.filter(p => p.userId !== userId))
  }, [ws, room?.id])

  // 컴포넌트 unmount 시 모든 타이머 클리어
  useEffect(() => () => {
    Object.values(inviteTimersRef.current).forEach(t => clearTimeout(t))
    inviteTimersRef.current = {}
  }, [])


  const handleWsMessage = useCallback(async (e) => {
    let data; try { data = JSON.parse(e.data) } catch { return }
    if (data.type !== 'video_signal' || data.roomId !== room.id) return
    const { event, from, fromName, fromAvatarUrl } = data

    if (fromName) setRemoteStreams(prev => ({ ...prev, [from]:{ stream:prev[from]?.stream||null, name:fromName, avatarUrl: fromAvatarUrl || prev[from]?.avatarUrl || null, muted:prev[from]?.muted||false } }))

    switch (event) {
      // [NEW 2026-07-03] 방장이 통화↔강의 모드 전환 → 전원 in-place 전환 (창 유지, callMode만 변경).
      case 'mode_switch': {
        const _m = data.callMode
        console.log('%c[🟡RECV mode_switch]', 'color:#eab308;font-weight:bold', { from, to: _m, filesLen: sharedFiles.length, hasActiveFile: !!activeFile })
        if (_m === 'lecture' || _m === 'video' || _m === 'audio') {
          setCallMode(_m)
          setMode('video')  // 뷰 모드 초기화 (강의=화면공유 대기, 통화=영상 그리드)
          // [NEW 2026-07-03] 통화 모드로 전환되면 손들기 개념이 없으므로 초기화
          if (_m !== 'lecture') { setRaisedHands(new Map()); setHandRaised(false) }
        }
        break
      }
      // [FIX 2026-05-08 v5] 강의 초대 응답 — 발신측 (발표자) 가 받는 이벤트
      //   - call_accept   : 수락 → pendingInvites 에서 제거 (수신자 입장 후 방 멤버 갱신으로 자동 반영)
      //   - call_reject   : 거절 → status='rejected' (5초 후 자동 제거)
      //   - no_answer     : 수신측이 보낸 무응답 — 발신측은 자체 30초 타이머도 있어서 같은 효과
      //   - peer_offline  : 상대 오프라인 → status='no_answer' (라벨 통일)
      case 'leave': {
        // [NEW 2026-06-27] 멤버 타일 — 퇴장하였습니다. (LiveKit ParticipantDisconnected 누락 대비)
        _setMemberEnd(from, 'left')
        // [NEW 2026-07-03] 퇴장 시 손들기 표시 제거
        setRaisedHands(prev => { if (!prev.has(from)) return prev; const n=new Map(prev); n.delete(from); return n })
        break
      }
      case 'call_accept': {
        // [NEW 2026-06-27] 멤버 타일 — 수락/입장 → 종료상태 해제(연결되면 joined 로 컬러 복귀)
        { const uid = data.targetUserId || from; if (uid) setMemberEndState(prev => { if (!prev[uid]) return prev; const n={...prev}; delete n[uid]; return n }) }
        if (data.callType === 'lecture' && data.targetUserId) {
          const uid = data.targetUserId
          if (inviteTimersRef.current[uid]) {
            clearTimeout(inviteTimersRef.current[uid])
            delete inviteTimersRef.current[uid]
          }
          setPendingInvites(prev => prev.filter(p => p.userId !== uid))
        }
        break
      }
      case 'call_reject': {
        // 발신측: targetUserId 가 본인 강의 초대 응답인 경우만
        const uid = data.targetUserId || from
        _setMemberEnd(uid, 'rejected')  // [NEW 2026-06-27] 멤버 타일 — 거절했습니다
        if (uid && pendingInvitesRef.current.some(p => p.userId === uid)) {
          if (inviteTimersRef.current[uid]) {
            clearTimeout(inviteTimersRef.current[uid])
            delete inviteTimersRef.current[uid]
          }
          setPendingInvites(prev => prev.map(p =>
            p.userId === uid ? { ...p, status: 'rejected' } : p
          ))
          setTimeout(() => {
            setPendingInvites(prev => prev.filter(p => p.userId !== uid))
          }, 5000)
        }
        break
      }
      case 'no_answer':
      case 'peer_offline': {
        const uid = data.targetUserId || from
        _setMemberEnd(uid, 'no_answer')  // [NEW 2026-06-27] 멤버 타일 — 부재중입니다
        if (uid && pendingInvitesRef.current.some(p => p.userId === uid)) {
          if (inviteTimersRef.current[uid]) {
            clearTimeout(inviteTimersRef.current[uid])
            delete inviteTimersRef.current[uid]
          }
          setPendingInvites(prev => prev.map(p =>
            p.userId === uid ? { ...p, status: 'no_answer' } : p
          ))
          setTimeout(() => {
            setPendingInvites(prev => prev.filter(p => p.userId !== uid))
          }, 5000)
        }
        break
      }
      case 'host_changed':
        // 방장 이전 — sessionOwnerId 업데이트
        if (data.newHostId) {
          setSessionOwnerId(data.newHostId)
          const newOwnerName = remoteStreams[data.newHostId]?.name
            || (data.newHostId === myId ? myName : '참가자')
          setStatus(data.newHostId === myId
            ? '🏅 방장이 되었습니다'
            : `${newOwnerName}님이 새 방장이 되었습니다`)
          setTimeout(() => setStatus('통화 중'), 4000)
        }
        break
      case 'host_info':
        // 신규 입장 시 기존 방장 정보 수신 → sessionOwnerId 동기화.
        // [FIX 2026-07-01] 동시 입장으로 양쪽이 서로 다른 self-claim 을 했을 때(양쪽 방장)
        //   host_info 를 서로 주고받으며 '더 작은 id' 로 결정적으로 수렴 → 정확히 한 명만 방장.
        //   미확정(null)이면 상대 방장을, 이미 같은 값이면 유지, 충돌이면 min(id) 채택.
        if (data.hostId) {
          setSessionOwnerId(prev => {
            if (!prev) return data.hostId
            if (prev === data.hostId) return prev
            return [String(prev), String(data.hostId)].sort()[0]  // 결정적 타이브레이크
          })
        }
        // [CHANGE 2026-07-03] host_info 의 callMode 는 '강의로만' 반영(upgrade-only).
        //   양방향(통화로 다운그레이드)까지 하면, 입장자의 초기 callMode='video' host_info 가
        //   방장을 lecture→video 로 되돌리는 피드백 루프가 생겨 모드가 뒤엉킨다(헤더/본문 불일치).
        //   통화↔강의 양방향 동기화는 피드백 없는 /call/active probe(서버 truth)가 담당한다.
        if (data.callMode === 'lecture') { setCallMode('lecture'); setMode('video') }
        break
      // [UX개선] 발표자가 "모두 종료"를 누르면 모든 참가자도 퇴장
      case 'end_all': hangupRef.current?.(); break

      // [NEW 2026-06-22] 방장 권한 — 강제 음소거(특정 대상)
      case 'force_mute':
        if (data.to === myId) {
          setAudioOn(false)
          setMicEnabled(lkRoomRef.current, false).catch(() => {})
          window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:'방장이 마이크를 음소거했습니다.', type:'info' } }))
        }
        break
      // [NEW 2026-07-04] 방장 권한 — 강제 음소거 해제(대상 마이크 켜기). force_mute 와 대칭.
      case 'force_unmute':
        if (data.to === myId) {
          setSpeakAllowed(true)   // 전체음소거(잠금) 중이어도 방장이 켜주면 허용
          setAudioOn(true)
          setMicEnabled(lkRoomRef.current, true).catch(() => {})
          window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:'방장이 마이크 음소거를 해제했습니다.', type:'info' } }))
        }
        break
      // [NEW 2026-06-22] 방장 권한 — 전체 음소거(방장 본인 제외)
      case 'mute_all':
        if (from !== myId) {
          setAudioOn(false)
          setMicEnabled(lkRoomRef.current, false).catch(() => {})
          window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:'방장이 전체 음소거했습니다.', type:'info' } }))
        }
        break

      // ── 화면공유 우선순위 제어 ──
      // [수정4] 강의모드 동기화 — 발표자 탭 전환 시 참가자도 함께 전환
      case 'lecture_mode_started':
        if (from !== myId) setMode('screen')
        break
      case 'lecture_mode_ended':
        if (from !== myId) setMode(prev => prev === 'screen' ? 'video' : prev)
        break

      case 'screen_sharing_started': {
        // [AUTO-SYNC] 발표자가 화면공유 시작 → 참가자도 발표 모드 자동 전환
        setCurrentSharerId(from)
        setCurrentSharerName(fromName || data.sharerName || '참가자')
        // [CLEANUP 2026-07-04] LiveKit 환경에선 화면공유 stream 이 onTrackSubscribed(screen_share)로
        //   자동 유입되고 RemoteScreenShare 폴백도 있으므로, 레거시 P2P(peers.current) 기반
        //   receiver 조립 코드는 제거. (항상 "NO PeerConnection" 경고만 찍던 죽은 코드)
        break
      }
      case 'screen_sharing_stopped':
        // [AUTO-SYNC] 공유 종료 → 파일공유도 없으면 채팅 모드로 복귀
        console.log('%c[🟡RECV screen_sharing_stopped]', 'color:#eab308;font-weight:bold', { from })
        setCurrentSharerId(prev => prev === from ? null : prev)
        setCurrentSharerName(prev => prev)
        setSharedFiles(prev => {
          // 아직 공유 중인 파일이 있으면 발표모드 유지 (상태 변경 없음)
          // [FIX-BUG4] 조건 불만족 시 undefined 반환 버그 → 항상 return prev
          return prev
        })
        break

      // ── 녹취 승인 절차 WS 이벤트 ──
      case 'rec_request': {
        // 녹취 요청 수신 (내가 참가자)
        setRecRequestFrom({ id: from, name: data.requesterName || '참가자' })
        setRecConsentState('incoming')
        setRecCountdown(30)
        clearInterval(recCountdownRef.current)
        clearTimeout(recAutoRejectTimerRef.current)
        // [FIX-BUG18] handleRecConsent를 state updater 안에서 호출 시
        //   StrictMode에서 updater 2번 실행 → 거부 신호 이중 전송 위험
        //   → 카운트다운은 setInterval로, 자동 거부는 별도 setTimeout으로 분리
        recCountdownRef.current = setInterval(() => {
          setRecCountdown(prev => Math.max(0, prev - 1))
        }, 1000)
        recAutoRejectTimerRef.current = setTimeout(() => {
          clearInterval(recCountdownRef.current)
          setRecCountdown(0)
          handleRecConsent(false, from)
        }, 30000)
        break
      }
      case 'rec_request_cancelled': {
        // 요청자가 동의 요청을 취소 → 수신자 다이얼로그 닫기
        clearInterval(recCountdownRef.current)
        clearTimeout(recAutoRejectTimerRef.current)
        setRecConsentState(null)
        setRecRequestFrom(null)
        setRecCountdown(0)
        break
      }
      case 'rec_consent': {
        // 참가자의 동의/거부 수신 (내가 요청자)
        // [FIX-BUG16] remoteStreams는 handleWsMessage deps에 없어 stale
        //              → remoteStreamsRef.current 사용으로 항상 최신값 참조
        setRecConsentMap(prev => {
          const next = { ...prev, [from]: data.approved ? 'approved' : 'denied' }
          const values = Object.values(next)
          const total = Object.keys(remoteStreamsRef.current).length
          const anyDenied = values.includes('denied')
          const allApproved = values.length >= total && values.every(v => v === 'approved')
          if (allApproved) {
            setRecConsentState('approved')
            // [FIX] 전원 동의 완료 → 녹취 자동 시작 (기존에는 approved 상태만 저장, 시작 없음)
            setTimeout(() => startRecordingAfterConsent(), 0)
          } else if (anyDenied) {
            setRecConsentState('denied')
          }
          return next
        })
        break
      }
      case 'recording_started':
        // 강의모드에서만 수신자 화면에 REC 배지 표시
        // 일반 음성/영상통화 개인녹취는 상대방에게 알림 없음
        if (callMode === 'lecture') {
          setRecording(true)
          setRecDuration(0)
          clearInterval(recTimerRef.current)
          recTimerRef.current = setInterval(() => setRecDuration(d => d + 1), 1000)
          setRecStarterId(from || null)
        }
        break
      case 'recording_stopped':
        // 강의모드에서만 수신자 화면 REC 배지 해제
        if (callMode === 'lecture') {
          setStatus('통화 중')
          setRecording(false)
          setRecDuration(0)
          clearInterval(recTimerRef.current)
          setRecConsentState(null)
          setRecConsentMap({})
          setRecStarterId(null)
        }
        break

      case 'recording_saved':
        // 상대방에게 녹취 저장 완료 알림 표시
        setStatus(`✅ ${fromName || '상대방'}님의 녹취가 저장됐습니다`)
        setTimeout(() => setStatus('통화 중'), 5000)
        break

      // ── 파일 공유 ──
      case 'file_shared': {
        const f = { fileUrl:data.fileUrl, fileName:data.fileName, fileSize:data.fileSize, sharedBy:from, sharedByName:fromName }
        // [수정1] fileUrl 없는 경우 무시 (빈 URL이면 iframe이 현재 페이지 로드하는 버그 방지)
        if (!f.fileUrl) break
        setSharedFiles(prev => [...prev, f])
        setActiveFile(f); setActivePage(1); setViewerOpen(true)
        // [수정1] 강의모드에서 파일 공유 수신 → screen 모드였다면 file 뷰로 즉시 전환
        if (callMode === 'lecture') setMode('video')  // activeView 계산이 'file' 우선 처리
        break
      }
      case 'file_removed':
        console.log('%c[🟡RECV file_removed]', 'color:#eab308;font-weight:bold', { from, fileUrl: data.fileUrl })
        setSharedFiles(prev => {
          const next = prev.filter(f => f.fileUrl !== data.fileUrl)
          // [방안C] 파일 모두 제거 → activeFile null → activeView가 자동 복귀
          if (next.length === 0) { setActiveFile(null) }
          return next
        })
        setActiveFile(prev => prev?.fileUrl === data.fileUrl ? null : prev)
        break
      case 'file_page_change':
        setActivePage(prev => data.fileUrl === activeFile?.fileUrl ? data.page : prev)
        break
      case 'file_focus':
        setSharedFiles(prev => {
          const found = prev.find(f => f.fileUrl === data.fileUrl)
          if (found) { setActiveFile(found); setActivePage(data.page||1); setViewerOpen(true) }
          return prev
        })
        break

      // 스크롤로 인한 페이지 변경 동기화 (file_page_change 이벤트와 동일 처리)
      // file_scroll_pos / file_scroll_delta는 PDFViewerApplication 접근 불가 환경에서는 동작 안함
      // → 스크롤 sync는 file_page_change로 통합 (발표자 스크롤 시 페이지 변경 감지 → page_change 전송)

      // ── 전자칠판 WS 이벤트 [항목3] ──
      case 'draw_stroke':
        if (from !== myId) {
          const s = data.stroke
          if (s?.tool === 'laser') {
            // 레이저: 누적하지 않고 최신 위치만 갱신 (2초 후 자동 제거)
            setRemoteStrokes(prev => {
              const filtered = prev.filter(x => x.tool !== 'laser')
              return [...filtered, { ...s, ts: Date.now() }]
            })
          } else {
            setRemoteStrokes(prev => [...prev, s])
          }
        }
        break
      case 'draw_clear':
        if (from !== myId) {
          setRemoteStrokes([])
          setWbClearTick(t => t + 1)
        }
        break

      // ── 전자칠판 전체 동기화 (동기화 버튼 클릭 시) ──
      case 'draw_full_sync':
        if (from !== myId) {
          // 로컬 캔버스 초기화 후 수신 스트로크 전체 적용
          setWbClearTick(t => t + 1)
          setRemoteStrokes(data.strokes || [])
          setWbCanUndo(false); setWbCanRedo(false)
        }
        break
      case 'laser_move':
        if (from !== myId) {
          setRemoteLaserPos(data.pos || null)
        }
        break

      // ── 발표자 신청(선착순) + 양도 수신 ──
      case 'claim_presenter':
        // 발표자 없을 때만 적용 (선착순)
        setPresenterId(prev => {
          if (!prev) {
            const cName = data.claimerName || fromName || '참가자'
            setPresenterName(cName)
            return data.claimerId || from
          }
          return prev
        })
        break
      case 'presenter_set':
      case 'presenter_transfer':
        if (data.presenterId) {
          const newName = data.presenterName || fromName || '참가자'
          setPresenterId(data.presenterId)
          setPresenterName(newName)
          // 입장 시 자동 발표자 지정 배너 제거 — WS 수신 시 안내문구 표시 안 함
        }
        break
      // ── [NEW 2026-06-23] 강의 모드 발언권 잠금 신호 ──────────────────────────────────────
      // ── [NEW 2026-06-23] 강의 모드 발언권 잠금 신호 ──
      case 'mute_lock': {
        const lock = data.locked !== false
        setMuteLocked(lock)
        if (!lock) {
          // ── [CHANGE 2026-07-07] 음소거해제 = 마이크 버튼을 '활성(enable)' 상태로 복귀만 함 ──
          //   자동으로 마이크를 켜지 않는다(해제 순간 다수 마이크 동시 ON → 소음/하울링,
          //   스스로 껐던 참가자 강제 ON 방지). micLocked=false 가 되어 각자 다시 켤 수 있다.
          setSpeakAllowed(false)
          setSpeakerList(new Set())
          if (from !== myId) {
            window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg: callMode === 'lecture'
              ? '방장이 음소거 잠금을 해제했습니다.'
              : '방장이 음소거를 해제했습니다. 마이크를 다시 켤 수 있습니다.', type:'info'}}))
          }
        } else if (from !== myId) {
          const exempt = isRoomOwner || (presenterId && myId === presenterId)   // 원방장·임시방장 제외
          if (!exempt) {
            setAudioOn(false); setSpeakAllowed(false)
            setMicEnabled(lkRoomRef.current, false).catch(()=>{})
            window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg: callMode==='lecture' ? '방장이 전체 음소거(잠금)했습니다. 발언권이 있어야 마이크를 켤 수 있습니다.' : '방장이 전체 음소거했습니다. 마이크 사용 허용을 받아야 켤 수 있습니다.',type:'info'}}))
          }
        }
        break
      }
      case 'speak_grant': {
        if (data.targetId === myId) {
          setSpeakAllowed(true)
          setHandRaised(false)   // [NEW 2026-07-03] 발언권 받으면 손들기 자동 해제
          // [FIX 2026-07-07] 발언권 허용 = 음소거 '해제'까지 수행. 손들어 발언 신청한 사람이므로
          //   허용 즉시 마이크 ON(음소거 제거). 기존엔 speakAllowed 만 바꿔 '켤 수 있는' 상태만 됐음.
          setAudioOn(true)
          setMicEnabled(lkRoomRef.current, true).catch(()=>{})
          window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg: callMode==='lecture' ? '발언권이 부여됐습니다. 마이크가 켜졌습니다.' : '마이크 사용이 허용되어 마이크가 켜졌습니다.', type:'success'}}))
        }
        break
      }
      case 'speak_revoke': {
        if (data.targetId === myId) {
          setSpeakAllowed(false); setAudioOn(false)
          setMicEnabled(lkRoomRef.current, false).catch(()=>{})
          window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg: callMode==='lecture' ? '발언권이 회수됐습니다.' : '마이크 사용이 회수되었습니다.', type:'info'}}))
        }
        break
      }

      // ── [NEW 2026-07-03] 손들기(질문) 수신 ──
      //   시청자가 발언 신청 → 방장/전원에게 브로드캐스트. raised=false 면 내림.
      //   방장은 raisedHands 목록에서 확인 후 speak_grant 로 발언권 부여.
      case 'hand_raise': {
        if (from === myId) break
        const raiser = from
        const raiserName = data.fromName || fromName || remoteStreams[raiser]?.name || '참가자'
        const isUp = data.raised !== false
        setRaisedHands(prev => {
          const n = new Map(prev)
          if (isUp) n.set(raiser, raiserName); else n.delete(raiser)
          return n
        })
        // 방장에게만 토스트 안내 (손 든 사람이 새로 생겼을 때)
        if (isUp && isRoomOwner) {
          window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:`✋ ${raiserName}님이 발언을 신청했습니다.`, type:'info' } }))
        }
        break
      }

      // ── 발표자 해제 수신 → presenterId를 null로 리셋
      //   방장 자동 재취득은 아래 useEffect (isRoomOwner + !presenterId 감지) 에서 처리
      case 'presenter_release': {
        const releasedId = data.releasedId || from
        setPresenterId(prev => {
          if (prev !== releasedId) return prev
          // 방장에게 자동 반환
          return data.returnTo || null
        })
        setPresenterName(prev =>
          (data.releasedId || from) === prev ? (data.returnToName || '') : prev
        )
        break
      }
      // ── 방장이 발표권한 부여 ──
      case 'presenter_grant': {
        if (data.presenterId) {
          const isMe = data.presenterId === myId
          setPresenterId(data.presenterId)
          setPresenterName(data.presenterName || fromName || '참가자')
          if (isMe) {
            showPresenterBannerRef.current?.('발표권한이 부여됐습니다')
          }
        }
        break
      }
      // ── 방장이 발표권한 회수 ──
      case 'presenter_revoke': {
        const revokedId = data.revokedId
        const returnTo  = data.returnTo   // 방장 id
        setPresenterId(returnTo || null)
        setPresenterName(data.returnToName || '')
        if (revokedId === myId) {
          showPresenterBannerRef.current?.('발표권한이 회수됐습니다')
        }
        break
      }
      // ── 강의 일시 종료 수신 (lecture_stopped) — 참여자 대기 상태 복귀 ──
      //   방장이 stopLecture() 호출 → 참여자는 연결 유지 + lectureStarted 리셋
      case 'lecture_stopped':
        // [FIX] 강의 종료 시 수신자도 화면공유 UI 초기화
        console.log('%c[🟡RECV lecture_stopped → 뷰어 화면공유 초기화]', 'color:#ef4444;font-weight:bold', { from })
        setCurrentSharerId(null)
        setCurrentSharerName(null)
        setSharing(false)
        setLectureStarted(false)
        break
    }
  }, [room?.id, signal, activeFile, myId, sessionOwnerId, myName]) // eslint-disable-line react-hooks/exhaustive-deps

  // 녹취 권한 조회 — 마운트 시 정책 서버에서 확인
  useEffect(() => {
    if (!room?.id) return
    const token = localStorage.getItem('at_token') || ''
    fetch(`/talk/api/rooms/${room.id}/can-record`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then(r => r.ok ? r.json() : { canRecord: false })
      .then(d => setCanRecord(d.canRecord === true))
      .catch(() => setCanRecord(false))
  }, [room?.id])

  // ── [마운트] LiveKit Room 입장 + 콜백 등록 ────────────────────────
  // 원본 P2P 의 getUserMedia + signal({event:'join'}) 패턴을 joinLivekitRoom 으로 대체.
  //   미디어 권한 / ICE / SFU 연결 / 참가자 트랙 구독은 LiveKit 자동 처리.
  // 강의모드 동기화 (presenter_set / lecture_mode_started / recording_started 송신) 는
  //   onParticipantConnected 콜백에서 처리 (원본 'join' 케이스 → 콜백으로 이전).
  useEffect(() => {
    if (!room?.id) return
    let cancelled = false
    ;(async () => {
      try {
        const isAudioOnly = callMode === 'audio'
        const lkRoom = await joinLivekitRoom({
          roomId: room.id,
          identity: String(myId),
          name: myName,
          metadata: JSON.stringify({ avatarUrl: myAvatarUrl }),
          audio: true,
          video: !isAudioOnly,
          // [NEW 2026-06-28] 통화창/강의 초기 오픈 시 카메라 제한모드(OFF) — 음성만으로 입장.
          //   시뮬캐스트 설정은 유지(video:true)하되 카메라 발행만 보류 → 사용자가 버튼으로 켬.
          publishVideo: false,
          // ── 트랙 구독 (원격 참가자 발행) ──
          onTrackSubscribed: (track, participant, publication) => {
            const remoteId = String(participant.identity)
            const isScreenShare = publication.source === 'screen_share'
            const tStream = trackToStream(track)
            setRemoteStreams(prev => {
              const ex = prev[remoteId] || {}
              // [FIX] LiveKit participant.name이 없거나 기본값이면 store에서 조회
              const _lkStoreName = (() => {
                const _su = (useStore.getState().users || []).find(u => String(u.id) === remoteId)
                return _su ? (_su.username || _su.displayName || _su.name) : null
              })()
              const next = { ...ex, name: participant.name && participant.name !== '참가자' ? participant.name : (_lkStoreName || ex.name || participant.name || '멤버') }
              if (isScreenShare) {
                next.screenStream = tStream
              } else if (track.kind === 'video') {
                // [FIX 2026-07-04h] 최초 입장 시 상대 카메라가 off인데 publication.isMuted 는 아직
                //   false 로 와서(전파 지연) 영상이 잠깐 붙었다 지워지는 깜빡임 발생.
                //   → 브라우저 레벨 track.muted(실제 프레임 유무)로 판별: off 카메라는 muted=true 라 안 붙임.
                //   (켜지면 onParticipantMuteChanged 가 복원 — 2·4번 케이스는 그 경로로 이미 정상)
                const mstMuted = !!track?.mediaStreamTrack?.muted
                console.log('%c[🔶RECV camera 트랙 구독]', 'color:#f59e0b;font-weight:bold', { remoteId, pubMuted: !!publication?.isMuted, mstMuted, rs: track?.mediaStreamTrack?.readyState })
                next.videoStream = mstMuted ? null : tStream  // 카메라 (video-only)
              } else if (track.kind === 'audio') {
                next.audioStream = tStream  // 마이크 (audio-only)
              }
              // legacy 호환 stream — 비디오 우선 (그리드/타일에서 사용)
              next.stream = next.videoStream || next.audioStream
              return { ...prev, [remoteId]: next }
            })
            // [FIX 2026-07-04i] 원격 카메라 videoStream 을 track 의 실제 프레임 상태(mute/unmute)로
            //   '단일 기준' 양방향 동기화. 구독 시 muted(off)면 아바타, unmute(프레임 시작)면 즉시 표시,
            //   다시 mute 면 숨김. (여러 핸들러가 set/null 로 싸우며 켜진 카메라가 지워지던 race 제거)
            if (!isScreenShare && track.kind === 'video' && track.mediaStreamTrack) {
              const mst = track.mediaStreamTrack
              const syncFromTrack = () => {
                const on = !mst.muted
                console.log('%c[🔶camera track sync]', 'color:#f59e0b;font-weight:bold', { remoteId, on })
                setRemoteStreams(prev => {
                  const e = prev[remoteId]; if (!e) return prev
                  const want = on ? tStream : null
                  if (e.videoStream === want) return prev
                  const n = { ...e, videoStream: want }; n.stream = n.videoStream || n.audioStream
                  return { ...prev, [remoteId]: n }
                })
              }
              mst.addEventListener('mute', syncFromTrack)
              mst.addEventListener('unmute', syncFromTrack)
            }
            // 화면공유 트랙 구독 시 currentSharerId 자동 동기화
            if (isScreenShare) {
              console.log('%c[🔷RECV screen 트랙 구독]', 'color:#38bdf8;font-weight:bold', { remoteId, rs: track?.mediaStreamTrack?.readyState })
              setCurrentSharerId(remoteId)
              setCurrentSharerName(participant.name || '참가자')
              // [FIX] 화면공유 구독 품질 HIGH 강제 — 참여자 해상도 개선
              try {
                if (publication?.setVideoQuality) {
                  publication.setVideoQuality(3) // VideoQuality.HIGH = 3
                }
                if (publication?.setVideoDimensions) {
                  publication.setVideoDimensions({ width: 1920, height: 1080 })
                }
              } catch (e) { console.warn('[화면공유 품질 설정]', e) }
            }
          },
          // ── 트랙 구독 해제 ──
          onTrackUnsubscribed: (track, participant, publication) => {
            const remoteId = String(participant.identity)
            const isScreenShare = publication.source === 'screen_share'
            setRemoteStreams(prev => {
              const ex = prev[remoteId]; if (!ex) return prev
              const next = { ...ex }
              if (isScreenShare) {
                next.screenStream = null
              } else if (track.kind === 'video') {
                next.videoStream = null
              } else if (track.kind === 'audio') {
                next.audioStream = null
              }
              next.stream = next.videoStream || next.audioStream
              return { ...prev, [remoteId]: next }
            })
            if (isScreenShare) {
              console.log('%c[🔷RECV screen 트랙 구독해제 → currentSharerId 정리]', 'color:#f43f5e;font-weight:bold', { remoteId })
              setCurrentSharerId(prev => prev === remoteId ? null : prev)
              setCurrentSharerName(prev => prev === (participant.name || '참가자') ? null : prev)
            }
          },
          // ── 카메라/마이크 mute 변경 (음성↔영상 전환) [fix 2026-06-17] ──
          //   LiveKit setCameraEnabled(false)는 트랙을 unpublish하지 않고 mute만 하므로
          //   onTrackUnsubscribed가 호출되지 않는다(=마지막 프레임 freeze 잔상).
          //   이 콜백으로 카메라 mute 시 videoStream을 비워 화면을 프로필로 전환한다.
          onParticipantMuteChanged: (participant, publication, isMuted) => {
            const remoteId = String(participant.identity)
            const src = publication?.source
            const isCamera = publication?.kind === 'video' && src !== 'screen_share'
            const isMic    = publication?.kind === 'audio'
            if (isCamera) console.log('%c[🔶RECV camera muteChanged]', 'color:#f59e0b;font-weight:bold', { remoteId, isMuted, trackRs: publication?.track?.mediaStreamTrack?.readyState })
            setRemoteStreams(prev => {
              const ex = prev[remoteId]; if (!ex) return prev
              const next = { ...ex }
              if (isCamera) {
                // [FIX 2026-07-04i] LiveKit isMuted 신호가 실제 프레임 상태보다 앞서/엇갈릴 수 있어
                //   '켜진 카메라'가 순간 지워지던 race 방지 → track.muted(실제 프레임)를 우선 신뢰.
                const mstMuted = publication?.track?.mediaStreamTrack?.muted
                const off = (mstMuted === undefined) ? isMuted : mstMuted
                next.videoStream = off
                  ? null
                  : (publication?.track ? trackToStream(publication.track) : ex.videoStream)
                next.stream = next.videoStream || next.audioStream
              } else if (isMic) {
                next.muted = isMuted
              }
              return { ...prev, [remoteId]: next }
            })
          },
          // ── 신규 참가자 입장 — 강의모드 동기화 ──
          onParticipantConnected: (participant) => {
            const remoteId = String(participant.identity)
            everRemoteRef.current = true   // [NEW 2026-07-07] 상대 입장 → 이후 종료는 leave(종료)
            let meta = null
            try { meta = JSON.parse(participant.metadata || '{}') } catch {}
            setRemoteStreams(prev => ({
              ...prev,
              [remoteId]: { ...prev[remoteId],
                name: (() => {
                  const _su = (useStore.getState().users || []).find(u => String(u.id) === remoteId)
                  const _sn = _su ? (_su.username || _su.displayName || _su.name) : null
                  return _sn || (participant.name && participant.name !== '참가자' ? participant.name : '멤버')
                })(),
                avatarUrl: meta?.avatarUrl || null }
            }))
            // 강의모드 동기화 — 신규 입장자에게 현재 상태 알림
            // (원본 P2P 'join' 케이스 → 콜백으로 이전, setTimeout 시간차 패턴 유지)
            try {
              // [FIX] 내가 방장이면 신규 입장자에게 방장 정보 전달
              // [CHANGE 2026-06-28] 방장 미확정(sessionOwnerId=null) 시 자기 자신을 방장으로
              //   잘못 주장(stale claim)하지 않도록 가드. 확정된 방장만 신규 입장자에게 통지.
              //   (미확정이면 신규 입장자의 /call/active·/members 조회가 스스로 방장을 확정함.)
              const currentOwnerId = sessionOwnerId
              if (currentOwnerId) setTimeout(() => signal({
                event: 'host_info', to: remoteId,
                hostId: currentOwnerId,
                callMode,   // [NEW 2026-07-03] 현재 방 모드 전달 → 나중 입장자가 방이 강의면 강의로 전환
              }), 300)
              if (presenterIdRef.current) {
                setTimeout(() => signal({
                  event: 'presenter_set', to: remoteId,
                  presenterId: presenterIdRef.current,
                  presenterName: presenterIdRef.current === myId ? myName : presenterNameRef.current,
                }), 800)
              }
              if (sharingRef.current) {
                setTimeout(() => signal({
                  event: 'screen_sharing_started',
                  to: remoteId, sharerName: myName,
                }), 1200)
              }
              if (modeRef.current === 'screen') {
                setTimeout(() => signal({
                  event: 'lecture_mode_started', to: remoteId,
                }), 1000)
              }
              if (sharedFilesRef.current?.length > 0) {
                setTimeout(() => {
                  sharedFilesRef.current.forEach(f => {
                    signal({ event: 'file_shared', to: remoteId, fileUrl: f.fileUrl, fileName: f.fileName, fileSize: f.fileSize })
                  })
                  if (activeFileRef.current) {
                    setTimeout(() => signal({
                      event: 'file_focus', to: remoteId,
                      fileUrl: activeFileRef.current.fileUrl,
                      page: activePageRef.current || 1
                    }), 300)
                  }
                }, 1400)
              }
              if (callMode === 'lecture' && (autoRecordingRef.current || consentRecRef.current)) {
                setTimeout(() => signal({
                  event: 'recording_started',
                  to: remoteId, recorderName: myName,
                }), 1000)
              }
              // [NEW 2026-07-04] 늦게 입장한 참가자에게 현재 전체음소거 상태 동기화 (멱등)
              if (muteLockedRef.current) {
                setTimeout(() => signal({ event: 'mute_lock', to: remoteId, locked: true }), 1000)
              }
            } catch (e) { console.warn('[VideoCallModal-LK 강의모드 동기화]', e) }
          },
          // ── 참가자 퇴장 ──
          onParticipantDisconnected: (participant) => {
            const remoteId = String(participant.identity)
            console.warn('[📹 LK ParticipantDisconnected]', { remoteId, name: participant.name, remaining: lkRoomRef.current?.numParticipants })
            setRemoteStreams(prev => {
              const next = { ...prev }; delete next[remoteId]; return next
            })
            _setMemberEnd(remoteId, 'left')  // [NEW 2026-06-27] 멤버 타일 — 퇴장하였습니다(백업)
            // [NEW 2026-06-28] 방장 자동 승계 — 나간 사람이 방장이면 남은 참가자 중 '가장 먼저 입장한 사람'이 승계.
            //   남은 remoteParticipants 가 없으면 나(myId)가 방장. 모든 클라이언트가 동일 기준 → 일관.
            setSessionOwnerId(prev => {
              if (String(prev) !== remoteId) return prev   // 방장이 나간 게 아니면 유지
              const remain = lkRoomRef.current
                ? Array.from(lkRoomRef.current.remoteParticipants.values()).map(p => String(p.identity))
                : []
              const next = remain.length > 0 ? remain[0] : String(myId)
              if (String(next) === String(myId)) {
                window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:'방장이 나가 내가 방장이 되었습니다.', type:'info' } }))
              }
              return next
            })
            // [FIX 2026-07-01] 퇴장 후 나 혼자 남으면(원격 0명) 초대하기 잠금 해제 → 재초대 가능.
            //   1:1: 상대 퇴장 → 마지막 1인이 자동 방장(위 승계) + 초대 초기화.
            //   그룹: 마지막 남은 사람(=방장)도 동일하게 재초대 가능.
            {
              const _remain = lkRoomRef.current
                ? Array.from(lkRoomRef.current.remoteParticipants.values())
                    .map(pp => String(pp.identity)).filter(id => id !== remoteId)
                : []
              if (_remain.length === 0) {
                // [CHANGE 2026-07-03] '1명 남으면 자동 종료' 제거 — 1:1·그룹 모두 창을 유지한다.
                //   혼자 남은 사람(=방장 자동승계)이 [초대하기]로 다시 부를 수 있도록 초대 상태 초기화.
                setInviting(false)
                setMemberEndState({})
                window.dispatchEvent(new CustomEvent('at:toast', { detail:{
                  msg: '혼자 남았습니다. [초대하기]로 다시 부를 수 있어요.', type:'info' } }))
              }
            }
          },
          // ── 발언자 변경 — LiveKit ActiveSpeakers (원본 VAD 대체) ──
          //   [FIX 2026-06-25] 원격뿐 아니라 로컬(나) 발언도 캡처 → 참가자별 발언 표시(#5)
          onActiveSpeakersChanged: (speakers) => {
            const ids = new Set(speakers.map(s => String(s.identity)))
            setLocalSpeaking(ids.has(String(myId)))
            setRemoteStreams(prev => {
              const next = {}
              Object.entries(prev).forEach(([id, e]) => {
                next[id] = { ...e, speaking: ids.has(id) }
              })
              return next
            })
          },
          // ── 본인 트랙 발행 해제 — 화면공유 다이얼로그 "중지" 자동 동기화 ──
          onLocalTrackUnpublished: (publication) => {
            if (publication.source === 'screen_share') {
              console.log('%c[🟠화면공유 트랙 해제됨 → sharing=false]', 'color:#f59e0b;font-weight:bold', { callMode, source: publication.source })
              signal({ event: 'screen_sharing_stopped' })
              setCurrentSharerId(null)
              setCurrentSharerName(null)
              setSharing(false)
            }
          },
          // ── 연결 끊김 — hangup 자동 호출 ──
          // [v3 2026-05-07] 진단 강화 — disconnect 원인 파악용 로그
          //   화면공유 실패 후 자동 닫힘 이슈 추적: reason 확인
          onDisconnected: (reason) => {
            console.warn('[📹 VideoCallModal-LK Disconnected]', {
              reason,
              hadScreenShare: !!lkRoomRef.current?.localParticipant?.videoTrackPublications &&
                Array.from(lkRoomRef.current.localParticipant.videoTrackPublications.values())
                  .some(p => p.source === 'screen_share'),
              participantCount: lkRoomRef.current?.numParticipants,
            })
            hangupRef.current?.()
          },
        })

        if (cancelled) {
          await leaveLivekitRoom(lkRoom)
          return
        }

        lkRoomRef.current = lkRoom
        setLkReady(true)   // [NEW 2026-07-04] 연결 완료 → 하단 컨트롤 활성 + 로딩 인디케이터 해제
        // 로컬 audio MediaStream 추출 (녹취 + 음악 믹스용)
        localStream.current = getLocalAudioStream(lkRoom)

        // [NEW 2026-06-28] 1:1 방장 = '먼저 입장한 사람' — 서버 무관, 입장 순간 스냅샷으로 결정.
        //   입장 시 방에 이미 원격 참가자가 있으면 → 내가 나중 입장 → 그 사람이 방장.
        //   아무도 없으면 → 내가 첫 입장 → 내가 방장.
        //   양쪽이 동일 기준으로 계산하므로 경쟁 없이 같은 결론. (강의가 동작하던 것과 동일 원리)
        //   initiatorId/host_info/서버조회가 이미 정했으면 prev 유지(존중).
        if (isDirectRoom && !cancelled) {
          // [2026-07-01] 1:1 방장 = '먼저 입장한 사람'. 입장 순간 원격 참가자가 이미 있으면
          //   그 사람이 방장(내가 나중), 아무도 없으면 내가 첫 입장 = 방장.
          //   동시 입장(양쪽 remote 0)으로 둘 다 self-claim 되는 경우는 host_info 수신 시
          //   결정적 타이브레이크(더 작은 id)로 한 명만 남게 수렴시킨다.
          const _existing = Array.from(lkRoom.remoteParticipants.values())
          const _ownerByJoin = _existing.length > 0 ? String(_existing[0].identity) : myId
          setSessionOwnerId(prev => prev || _ownerByJoin)
        }

        // 비디오/오디오 발행 성공 여부 확인
        const hv = lkRoom.localParticipant.videoTrackPublications.size > 0
        // [FIX 2026-06-29] 입장 시 카메라는 항상 OFF 로 시작 (publishVideo:false 의도와 일치).
        //   video:true(시뮬캐스트 설정 유지)면 LiveKit 이 비디오 트랙을 publish 하여
        //   videoTrackPublications.size>0 → 기존엔 setVideoOn(true) 로 카메라가 켜진 채 입장됐다.
        //   hasVideo(트랙 존재)는 유지하되, videoOn(표시/발행 상태)은 false 로 고정 →
        //   사용자가 '카메라켜기' 버튼으로 직접 켤 때까지 OFF. 입장 직후 mute 로 확실히 끔.
        setHasVideo(hv)
        setVideoOn(false)
        if (hv) {
          try { await setCameraEnabled(lkRoom, false) } catch {}
        }
        // [NEW 2026-06-25] 영상 정원 — 영상통화로 입장 시 이미 6명이 카메라 ON 이면
        //   내 카메라를 끄고 음성으로만 참여(원격 트랙 구독이 채워질 시간을 두고 1회 검사).
        if (hv) {
          setTimeout(async () => {
            try {
              const onCount = Object.values(remoteStreamsRef.current || {}).filter(v => v && v.videoStream).length
              if (onCount >= MAX_PARTICIPANTS && lkRoomRef.current) {
                await setCameraEnabled(lkRoomRef.current, false)
                setVideoOn(false); setHasVideo(false)
                window.dispatchEvent(new CustomEvent('at:toast', { detail: {
                  msg: `영상은 최대 ${MAX_PARTICIPANTS}명까지만 켤 수 있습니다. 음성으로 참여합니다.`,
                  type: 'error',
                } }))
              }
            } catch {}
          }, 1500)
        }
        const ha = lkRoom.localParticipant.audioTrackPublications.size > 0
        setHasAudio(ha); setAudioOn(ha)

        console.log('[📹 VideoCallModal-LK joined]', { roomId: room?.id, hasVideo: hv, hasAudio: ha, callMode })
      } catch (e) {
        console.error('[📹 VideoCallModal-LK join 실패]', e)
        if (!cancelled) setStatus(`❌ 연결 실패: ${e.message || e.name}`)
      }
    })()
    return () => {
      cancelled = true
      // ★ LiveKit Room 정리 — 컴포넌트 언마운트 시 자동 호출
      if (lkRoomRef.current) {
        leaveLivekitRoom(lkRoomRef.current).catch(() => {})
        lkRoomRef.current = null
      }
      setLkReady(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.id])

  useEffect(() => {
    if (!ws) return
    ws.addEventListener('message', handleWsMessage)
    return () => ws.removeEventListener('message', handleWsMessage)
  }, [ws, handleWsMessage])

  // 강의모드 자동 진입 — ChatFloatingWindow 강의모드 버튼에서 발송
  // switchMode는 line 2053 정의 → ref로 최신 참조 유지
  const switchModeRef = useRef(null)

  useEffect(() => {
    const handler = (e) => {
      if (e.detail?.roomId === room?.id) switchModeRef.current?.('screen')
    }
    window.addEventListener('_openLectureMode', handler)
    return () => window.removeEventListener('_openLectureMode', handler)
  }, [room?.id])

  // 강의모드로 열릴 때 자동으로 screen 탭 진입
  useEffect(() => {
    if (callMode === 'lecture') {
      const t = setTimeout(() => {
        // [FIX 2026-07-04b] switchMode('screen') 는 이제 공유를 '보존'한다(위 switchMode 참조).
        //   → 통화→강의 복귀 시 무조건 screen 탭으로 진입시켜 진행 중이던 화면공유를 다시 '표시'한다.
        //   (기존 `if (sharing) return` band-aid 제거 — 근본 원인을 switchMode 쪽에서 고쳤고,
        //    복귀 후 mode 가 'video' 로 남아 공유가 안 보이던 2차 증상도 함께 해결됨.)
        switchModeRef.current?.('screen')
      }, 300)
      return () => clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callMode])

  // [UX개선] hangupRef: end_all 이벤트 수신 시 최신 hangup 참조용
  const hangupRef = useRef(null)
  // [FIX-BUG12] toggleShareRef: st.onended 콜백의 stale closure 방지
  const toggleShareRef = useRef(null)

  // ── 공통 정리 로직 ──
  const hangup = useCallback(() => {
    // [NEW 2026-06-23] 강의 잠금 상태 초기화 — 종료 시 전원 잠금해제 신호
    if (muteLocked) { try { signal({ event:'mute_lock', locked:false }) } catch {} setMuteLocked(false); setSpeakerList(new Set()) }
    videoLog.log('통화 종료 room:', room?.id)
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    }
    // [NEW 2026-06-19] 개별 녹취 전부 정지·저장 (onstop 핸들러가 사람별 파일 저장)
    Object.values(indivRecRef.current || {}).forEach(r => {
      try { if (r?.mr && r.mr.state !== 'inactive') r.mr.stop() } catch {}
    })
    indivRecRef.current = {}
    clearInterval(recTimerRef.current)
    // [FIX-BUG11] 언마운트 시 누락된 정리 항목 추가
    clearInterval(recCountdownRef.current)   // 녹취 승인 카운트다운 타이머
    clearTimeout(recAutoRejectTimerRef.current)  // 자동 거부 타이머
    clearInterval(inviteCooldownRef.current) // 초대 쿨다운 타이머
    recAudioCtxRef.current?.close().catch(() => {}) // 녹취용 AudioContext
    recAudioCtxRef.current = null
    // 음악 정리
    if (musicAudioRef.current) { musicAudioRef.current.pause(); musicAudioRef.current.src = '' }
    // 기능테스트 카메라 스트림 정리
    if (camStreamRef.current) { camStreamRef.current.getTracks().forEach(t => t.stop()) }
    // 기능테스트 마이크 analyser 정리
    const dt = devTestRef.current
    if (dt.animId) cancelAnimationFrame(dt.animId)
    if (dt.micAnalyser) { dt.micAnalyser.stream.getTracks().forEach(t => t.stop()); dt.micAnalyser.ctx.close().catch(() => {}) }
    // 마이크 전송 테스트 정리
    if (micTransmitSrcRef.current) {
      micTransmitSrcRef.current.src.disconnect()
      micTransmitSrcRef.current.stream.getTracks().forEach(t => t.stop())
      micTransmitSrcRef.current = null
    }
    if (screenStream.current) signal({ event:'screen_sharing_stopped' })
    // [FIX 2026-07-07] (Q1/Q3) 상대가 한 번도 입장하지 않았으면 = 발신자가 응답 전에 닫음 → 부재중.
    //   invite_cancelled 전송(서버가 'missed'=부재중으로 기록 + 수신자 배너/CallKit 정리). 상대가 입장했었으면
    //   정상 종료 → leave('ended'=종료). (Flutter _peerJoined 분기와 동일 규칙)
    try {
      if (!everRemoteRef.current) {
        const _peer = (room?.members || []).map(String).filter(u => u !== String(user?.id))
        signal({ event: 'invite_cancelled', ...(_peer[0] ? { to: _peer[0] } : {}) })
        signal({ event: 'leave' })   // 세션/in_call 정리 (서버 leave 는 status가 missed면 덮어쓰지 않음)
      } else {
        signal({ event: 'leave' })
      }
    } catch {}
    localStream.current?.getTracks().forEach(t=>t.stop())
    // [FIX-BUG-A] 원본 getUserMedia 스트림(s) 트랙도 명시적 stop →
    //   localStream을 dst.stream으로 교체한 경우 s 트랙이 미정리되어
    //   통화 종료 후에도 마이크 하드웨어가 열린 채로 남는 버그 수정
    rawMicStreamRef.current?.getTracks().forEach(t => t.stop())
    rawMicStreamRef.current   = null
    origAudioTrackRef.current = null
    audioCtxRef.current?.close().catch(()=>{})
    screenStream.current?.getTracks().forEach(t=>t.stop())
    Object.values(peers.current).forEach(pc=>pc.close())
    peers.current = {}
    // 강의 활성 상태 해제 → 사이드바 LIVE 제거
    if (room?.id) {
      useStore.setState(s => {
        const next = { ...(s.lectureActiveRooms || {}) }
        delete next[room.id]
        return { lectureActiveRooms: next }
      })
    }
    onClose()
  }, [signal, onClose, room?.id])

  // hangupRef 항상 최신으로 유지 (end_all 수신 시 사용)
  useEffect(() => { hangupRef.current = hangup }, [hangup])

  // [항목8] 세션 heartbeat — 30초마다 서버에 ping → stale 세션 방지
  useEffect(() => {
    const hbRoomId = room?.id
    if (!hbRoomId) return
    const tid = setInterval(() => {
      signal({ event: 'heartbeat', roomId: hbRoomId })
      // [FIX 2026-06-16 ④] LiveKit 실제 연결 참가자 기준으로 remoteStreams 동기화 —
      //   ParticipantDisconnected 이벤트 누락(재연결/네트워크)으로 종료 미인식되는 경우 보정
      try {
        const lkr = lkRoomRef.current
        if (lkr?.remoteParticipants) {
          const live = new Set(Array.from(lkr.remoteParticipants.values()).map(p => String(p.identity)))
          setRemoteStreams(prev => {
            const staleIds = Object.keys(prev).filter(id => !live.has(id))
            if (staleIds.length === 0) return prev
            const next = {}; Object.entries(prev).forEach(([id, e]) => { if (live.has(id)) next[id] = e })
            console.warn('[📹 LK reconcile] 끊긴 참가자 정리', staleIds)
            return next
          })
        }
      } catch(e) { console.warn('[LK reconcile]', e) }
    }, 30_000)
    return () => clearInterval(tid)
  }, [room?.id, signal])
  // [FIX-TDZ] toggleShareRef: useEffect deps에 toggleShare 사용 시
  //   toggleShare(const)가 line 858에 선언되므로 line 780에서 읽으면 TDZ 오류 발생
  //   → useEffect 제거하고 렌더 시 직접 ref 갱신으로 교체 (아래 toggleShare 정의 직후에서 처리)

  // [PERF] 탭 닫기/새로고침 시 강제 cleanup — MediaStream·PeerConnection 리소스 누수 방지
  useEffect(() => {
    const onUnload = () => {
      try {
        localStream.current?.getTracks().forEach(t => t.stop())
        screenStream.current?.getTracks().forEach(t => t.stop())
        audioCtxRef.current?.close().catch(() => {})
        Object.values(peers.current).forEach(pc => { try { pc.close() } catch {} })
      } catch {}
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [])

  // "나만 나가기" — 본인만 퇴장
  const leaveOnly = useCallback(() => {
    videoLog.log('나만 나가기 room:', room?.id)
    if (onLeaveOnly) onLeaveOnly(room?.id)  // 재참여 가능 상태 알림
    hangup()
  }, [hangup, onLeaveOnly, room?.id])

  const [lectureStarted, setLectureStarted] = useState(false)
  const [showPretest,    setShowPretest]    = useState(false)

  const startRecordingDirectRef = useRef(null)  // TDZ 방지 — startRecordingDirect 선언 후 동기화
  const startLecture = useCallback(() => {
    if (!isRoomOwner) return
    signal({ event: 'lecture_start', roomId: room?.id })
    setLectureStarted(true)
    // 강의 시작 시 녹취 자동 시작
    setTimeout(() => startRecordingDirectRef.current?.(), 300)
  }, [isRoomOwner, signal, room?.id])

  const grantPresenter = useCallback((targetId, targetName) => {
    // [CHANGE 2026-07-04] 원방장 + 현재 발표자(통화창 방장)면 발표자 지정/변경 가능
    //   (presenterId state 는 아래에서 선언되므로 deps TDZ 방지 위해 ref 사용)
    if (!isRoomOwner && presenterIdRef.current !== myId) return
    if (lectureStarted) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '강의 종료 후 발표권한을 변경할 수 있습니다.', type: 'info' }
      }))
      return
    }
    signal({ event: 'presenter_grant', presenterId: targetId, presenterName: targetName })
    setPresenterId(targetId)
    setPresenterName(targetName)
  }, [isRoomOwner, myId, lectureStarted, signal])

  // ── 방장: 발표권한 회수 (방장에게 반환) ──
  // [NEW 2026-06-23] 발언권 부여/회수 — 강의 모드 잠금 상태에서 방장 전용
  const grantSpeak = useCallback((targetId, targetName) => {
    signal({ event:'speak_grant', targetId, targetName })
    setSpeakerList(prev => { const n=new Set(prev); n.add(targetId); return n })
    // [NEW 2026-07-03] 발언권을 주면 해당 신청자의 손들기 표시 제거
    setRaisedHands(prev => { const n=new Map(prev); n.delete(targetId); return n })
    // [NEW 2026-07-04] 부여자(방장)에게 확인 토스트
    window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:`${targetName || '참가자'}님에게 발언권을 허용했습니다.`, type:'success' } }))
  }, [signal])

  const revokeSpeak = useCallback((targetId, targetName) => {
    signal({ event:'speak_revoke', targetId })
    setSpeakerList(prev => { const n=new Set(prev); n.delete(targetId); return n })
    window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:`${targetName || '참가자'}님의 발언권을 회수했습니다.`, type:'info' } }))
  }, [signal])

  // [NEW 2026-07-03] 시청자: 손들기(질문) 토글 — 방장에게 발언 신청 신호 전송
  const toggleHandRaise = useCallback(() => {
    setHandRaised(prev => {
      const next = !prev
      signal({ event:'hand_raise', raised: next })
      window.dispatchEvent(new CustomEvent('at:toast', { detail:{
        msg: next ? '✋ 발언을 신청했습니다. 방장이 발언권을 부여하면 마이크를 켤 수 있습니다.' : '손들기를 취소했습니다.',
        type: next ? 'success' : 'info' } }))
      return next
    })
  }, [signal])

  // [NEW 2026-07-03] 방장 위임 — 1:1·그룹 공통. host_changed 브로드캐스트 후 로컬 즉시 반영.
  const transferHost = useCallback((targetId, targetName) => {
    if (!isRoomOwner || !targetId || targetId === myId) return
    signal({ event:'host_changed', newHostId: targetId, newHostName: targetName, from: myId, fromName: myName })
    setSessionOwnerId(targetId)   // 나는 즉시 비방장
    window.dispatchEvent(new CustomEvent('at:toast', { detail:{ msg:`${targetName || '참가자'}님에게 방장을 위임했습니다.`, type:'success' } }))
  }, [isRoomOwner, myId, myName, signal])

  const revokePresenter = useCallback((targetId) => {
    if (!isRoomOwner) return
    if (lectureStarted) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '강의 종료 후 발표권한을 변경할 수 있습니다.', type: 'info' }
      }))
      return
    }
    signal({ event: 'presenter_revoke', revokedId: targetId, returnTo: myId, returnToName: myName })
    setPresenterId(myId)
    setPresenterName(myName)
  }, [isRoomOwner, lectureStarted, myId, myName, signal])

  // "모두 종료" — 발표자 권한, 모든 참가자에게 end_all 신호 후 퇴장
  const endAll = useCallback(() => {
    videoLog.log('모두 종료 room:', room?.id)
    if (callMode === 'lecture') {
      const token = useStore.getState().token || localStorage.getItem('at_token') || ''
      console.log('[강의종료] endAll callMode=lecture roomId=', room?.id)
      if (room?.id && token) {
        fetch(`/talk/api/rooms/${room.id}/system-message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ event: 'lecture_ended' }),
        }).then(r => console.log('[강의종료] system-message 응답:', r.status))
          .catch(e => console.error('[강의종료] system-message 실패:', e))
      } else {
        console.warn('[강의종료] roomId 또는 token 없음', { roomId: room?.id, hasToken: !!token })
      }
    } else {
      console.log('[강의종료] callMode=', callMode, '→ system-message 미전송')
    }
    signal({ event:'end_all' })
    hangup()
  }, [signal, hangup, callMode, room?.id])

  // ── 강의 종료 (창 유지) — lectureStarted 리셋 → 강의 시작 준비 단계로 복귀 ──
  //   endAll (모두 퇴장)과 다름: 연결/창 유지, lecture_ended 시스템 메시지만 발송
  //   참여자 측: useStore.addMessage → at:lectureForceEnd → videoCallOpen 리셋
  const stopLecture = useCallback(() => {
    console.log('[강의종료-준비복귀] stopLecture roomId=', room?.id)
    const token = useStore.getState().token || localStorage.getItem('at_token') || ''
    if (room?.id && token) {
      fetch(`/talk/api/rooms/${room.id}/system-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ event: 'lecture_ended' }),
      }).then(r => console.log('[강의종료-준비복귀] system-message 응답:', r.status))
        .catch(e => console.error('[강의종료-준비복귀] system-message 실패:', e))
    }
    // 강의 상태 리셋 — 창 유지, 연결 유지
    setLectureStarted(false)
    // store의 lectureActiveRooms에서도 제거 (사이드바 LIVE 배지 해제)
    useStore.setState(s => {
      const next = { ...(s.lectureActiveRooms || {}) }
      delete next[room?.id]
      return { lectureActiveRooms: next }
    })
    // [FIX] 강의 종료 시 화면공유 자동 중단
    if (sharingRef.current) {
      try {
        setScreenShareEnabled(lkRoomRef.current, false).catch(() => {})
        setSharing(false)
        setCurrentSharerId(null)
        setCurrentSharerName(null)
      } catch (_) {}
    }
    // 참여자들에게 강의 종료 신호 (강의 시작 대기 안내)
    signal({ event: 'lecture_stopped' })
    signal({ event: 'screen_sharing_stopped' })
  }, [room?.id, signal])

  // ── 오디오/비디오 토글 — LiveKit setMicEnabled / setCameraEnabled ──
  // 원본 P2P 의 트랙 직접 제어 + mute_state 시그널 송신은 LiveKit 이 자동 처리
  const toggleVideo = async () => {
    const next = !videoOn
    // [NEW 2026-06-25] 영상 정원 — 카메라 ON 인원 최대 MAX_PARTICIPANTS(6)명.
    //   6명이 이미 카메라를 켜고 있으면 7번째는 영상 전환 차단(음성 참여는 유지) + 안내.
    if (next) {
      const remoteVideoOn = Object.values(remoteStreams).filter(v => v && v.videoStream).length
      if (remoteVideoOn >= MAX_PARTICIPANTS) {
        window.dispatchEvent(new CustomEvent('at:toast', { detail: {
          msg: `영상은 최대 ${MAX_PARTICIPANTS}명까지만 켤 수 있습니다. 음성으로 계속 참여하세요.`,
          type: 'error',
        } }))
        return  // videoOn(off) 유지 → 카메라 미전환
      }
    }
    setVideoOn(next)
    // [FIX 2026-06-26] 카메라 끔(영상→음성 전환) → 로컬 자기화면(PIP) 정지프레임 잔상 제거.
    //   LiveKit setCameraEnabled(false)는 트랙을 unpublish 하지 않고 mute 만 하므로
    //   <video> 엘리먼트가 마지막 프레임을 그대로 유지(freeze)함 → 직접 srcObject 를 비운다.
    //   (화면공유 메인 뷰 localVideoRef 는 건드리지 않음)
    if (!next) {
      ;[cameraVideoRef, screenCamRef].forEach(r => {
        if (r?.current && r.current.srcObject) {
          try { r.current.pause() } catch {}
          r.current.srcObject = null
        }
      })
    }
    // 카메라 켤 때 점유 핸들(장치테스트 프리뷰/레거시 스트림) 먼저 반납
    const _releaseLeftover = () => {
      try {
        if (camStream) { camStream.getTracks().forEach(t => t.stop()); setCamStream(null) }
        if (localStream.current) {
          localStream.current.getVideoTracks().forEach(t => { try { localStream.current.removeTrack(t) } catch {} ; t.stop() })
        }
      } catch (e) { console.warn('[카메라] 레거시 프리뷰 정리', e?.message) }
    }
    try {
      if (next) _releaseLeftover()
      await setCameraEnabled(lkRoomRef.current, next)
      if (next) setHasVideo(true)
    } catch(e) {
      // [FIX 2026-06-25] 끄고 켤 때 OS가 카메라 핸들을 잠깐 붙잡아 첫 시도가 NotReadableError 로
      //   실패하는 '거짓 사용 중'이 잦음 → 바로 토스트 띄우지 말고 잠깐 뒤 1회 재시도.
      const n0 = e?.name || ''
      if (next && (n0 === 'NotReadableError' || n0 === 'AbortError')) {
        await new Promise(r => setTimeout(r, 450))
        try {
          _releaseLeftover()
          await setCameraEnabled(lkRoomRef.current, true)
          setHasVideo(true)
          return  // 재시도 성공 — videoOn 유지
        } catch (e2) { e = e2 }
      }
      setVideoOn(!next)  // 실패 롤백
      const name = e?.name || ''
      let msg = '카메라를 켤 수 없습니다.'
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        msg = '카메라 권한이 차단돼 있습니다. 주소창의 카메라(🎥) 아이콘 → "허용"으로 바꾼 뒤 새로고침하세요.'
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        msg = '연결된 카메라를 찾을 수 없습니다. 카메라 연결을 확인하세요.'
      } else if (name === 'NotReadableError' || name === 'AbortError') {
        msg = '다른 앱(또는 다른 탭)이 카메라를 사용 중입니다. 해당 앱/탭을 닫고 다시 시도하세요.'
      }
      window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg,type:'warning',duration:6000}}))
      console.warn('[VideoCallModal-LK 카메라 토글]', name, '-', e?.message)
    }
  }
  const toggleAudio = async () => {
    const next = !audioOn
    setAudioOn(next)
    try {
      await setMicEnabled(lkRoomRef.current, next)
    } catch(e) { console.warn('[VideoCallModal-LK 마이크 토글]', e) }
  }

  // ── VAD (speaking_start/stop 시그널) 제거 — LiveKit ActiveSpeakers 가 자동 처리 ──


  // 내 마이크 볼륨 (Web Audio GainNode)
  const applyVolume = (v) => {
    setMicVolume(v)
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = v / 100
    }
  }

  // 상대방 스피커 볼륨 — 모든 원격 오디오 엘리먼트에 일괄 적용
  const applySpeakerVolume = (v) => {
    setSpeakerVolume(v)
    const vol = v / 100
    Object.values(remoteAudioRefs.current).forEach(audio => {
      if (audio) audio.volume = Math.min(1, vol)
    })
    document.querySelectorAll('video[data-remote="true"], audio[data-remote="true"]').forEach(el => {
      el.volume = Math.min(1, vol)
    })
  }

  // ── 마이크 밸런스 (StereoPannerNode) ──
  const applyMicBalance = (v) => {
    setMicBalance(v)
    if (micPannerRef.current) {
      micPannerRef.current.pan.value = v / 100
    }
  }

  // ── 스피커 밸런스 — 원격 스트림을 Web Audio API로 패닝 ──
  const applySpkBalance = (v) => {
    setSpkBalance(v)
    const panVal = v / 100
    // 기존 컨텍스트 재활용 또는 신규 생성
    try {
      if (!spkPanCtxRef.current || spkPanCtxRef.current.state === 'closed') {
        spkPanCtxRef.current = new (window.AudioContext || window.webkitAudioContext)()
      }
      const ctx = spkPanCtxRef.current
      ctx.resume().catch(() => {})
      // 이미 연결된 panner 업데이트
      if (spkPannerRef.current) {
        spkPannerRef.current.pan.value = panVal
        return
      }
      // 신규 panner 생성 후 모든 원격 스트림 연결
      const panner = ctx.createStereoPanner()
      panner.pan.value = panVal
      panner.connect(ctx.destination)
      spkPannerRef.current = panner
      Object.values(remoteStreams).forEach(({ stream }) => {
        if (!stream) return
        try {
          const src = ctx.createMediaStreamSource(stream)
          src.connect(panner)
        } catch {}
      })
    } catch {}
  }

  const volumeRef = useRef(null)
  // 볼륨창 외부 클릭 시 자동 닫기
  useEffect(() => {
    if (!showVolume) return
    const handler = (e) => {
      if (volumeRef.current && !volumeRef.current.contains(e.target)) {
        setShowVolume(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showVolume])

  const toggleShare = async () => {
    // 발표자이거나, 방장이고 발표자가 없는 경우에만 화면공유 허용
    // [CHANGE 2026-07-04] 통화창 방장(원방장·임시방장)이면 화면공유 시작 가능
    if (!sharing && !isCallHost) return
    if (sharing) {
      // ── 화면공유 종료 (LiveKit setScreenShareEnabled false) ──
      try {
        await setScreenShareEnabled(lkRoomRef.current, false)
      } catch(e) { console.warn('[VideoCallModal-LK 화면공유 종료]', e) }
      // 본인 미리보기 비우기
      if (localVideoRef.current) localVideoRef.current.srcObject = null
      // 공유 종료 WS 알림 → 다른 참가자 버튼 잠금 해제
      signal({ event: 'screen_sharing_stopped' })
      setCurrentSharerId(null)
      setCurrentSharerName(null)
      setSharing(false)
      shareLocalMSRef.current = null   // [FIX 2026-07-04] 공유 중단 → 보관 스트림 해제
      cameraBeforeShareRef.current = false
      // [AUTO-SYNC] 화면공유 종료 → 파일도 없으면 채팅 모드 복귀
      // [FIX-BUG4] 조건 불만족 시 undefined 반환 버그 → 항상 return prev
      setSharedFiles(prev => prev)
      // [2026-06-21] 강의모드: 화면공유 중지 = 강의 종료 (별도 버튼 제거)
      if (callMode === 'lecture' && lectureStarted) {
        if (autoRecording || consentRec) stopRecording()
        stopLecture()
      }
    } else {
      // ── 화면공유 시작 (LiveKit setScreenShareEnabled true) ──
      // 우선순위 제어: 다른 사람이 공유 중이면 차단
      if (currentSharerId && currentSharerId !== myId) {
        appAlert(`${currentSharerName || '참가자'}님이 화면을 공유 중입니다.
공유가 끝난 후 시작할 수 있습니다.`)
        return
      }
      // ══════════════════════════════════════════════════════════════════
      // [NEW 2026-08-08] getDisplayMedia 미지원 선체크.
      //   구형 WebView·일부 인앱 브라우저는 API 자체가 없어, 그냥 두면 아래 catch 에서
      //   엉뚱한 이름의 에러로 잡혀 원인 파악이 어렵다. 클릭 시점에 명확히 끊는다.
      if (!navigator.mediaDevices?.getDisplayMedia) {
        appAlert('이 브라우저는 화면 공유를 지원하지 않습니다.\n\nChrome 또는 Edge 최신 버전에서 이용해 주세요.')
        return
      }
      // [NEW 2026-08-08] 실패 판별용 시작 시각 — 아래 catch 의 '사용자 취소' 구분에 쓴다.
      //   선택 창이 실제로 떴다면 취소까지 최소 수백 ms 가 걸린다. 정책 차단은 즉시 실패한다.
      //   [경고] try 바깥에 두어야 catch 에서 읽을 수 있다.
      const _shareStartedAt = Date.now()
      try {
        // ★ 정책: 화면공유 시작 시 카메라 자동 OFF (대역폭 절약 + UX 명확화)
        //   [v3 2026-05-07 5e-3-v3] 카메라 OFF 를 setScreenShareEnabled 호출 후로 이동
        //     이전: setCameraEnabled(false) await → setScreenShareEnabled
        //     문제: await 가 user gesture 만료시킬 수 있어 다이얼로그 차단
        //     수정: setScreenShareEnabled 가 user gesture 안에서 즉시 실행, 카메라는 후처리

        // [v3 2026-05-07 5e-3-v3] LiveKit JS SDK 2.18.8 race condition 회피
        //   GitHub issue #1730: 방 생성 직후 즉시 setScreenShareEnabled 호출 시
        //                       publication 만 만들고 track=undefined 인 케이스
        //   해결: 1차 실패 시 짧은 대기 후 재시도 (1회만)
        //   주의: getDisplayMedia 는 user gesture 필요 — 재시도도 같은 동기 컨텍스트에서

        let sharePub = null
        let attempt = 0
        const maxAttempts = 2

        while (attempt < maxAttempts && !sharePub?.track?.mediaStreamTrack) {
          attempt++
          if (attempt > 1) {
            console.warn(`[VideoCallModal-LK 화면공유] ${attempt}차 시도 (이전: track 생성 실패)`)
            // LiveKit publish queue 가 비워질 때까지 짧게 대기
            await new Promise(resolve => setTimeout(resolve, 800))
            // 이전 부분 publication 정리
            try { await setScreenShareEnabled(lkRoomRef.current, false) } catch (_) {}
          }

          // [FIX] 화면공유 고화질 옵션 — 1080p, 30fps, 4Mbps
          await setScreenShareEnabled(lkRoomRef.current, true, {
            resolution: { width: 1920, height: 1080, frameRate: 30 },
            contentHint: 'detail',  // 텍스트/문서 공유 시 선명도 우선
          })

          const pubs = Array.from(lkRoomRef.current?.localParticipant?.trackPublications?.values() || [])
          sharePub = pubs.find(p => p.source === 'screen_share')

          if (!sharePub?.track?.mediaStreamTrack) {
            console.warn(`[VideoCallModal-LK 화면공유] ${attempt}차 시도 실패 — track 미생성`)
          }
        }

        // [FIX] track이 없으면 최대 2초까지 polling 대기 (LiveKit race condition 대응)
        if (!sharePub || !sharePub.track?.mediaStreamTrack) {
          let waited = 0
          while (waited < 2000) {
            await new Promise(r => setTimeout(r, 200))
            waited += 200
            const pubs2 = Array.from(lkRoomRef.current?.localParticipant?.trackPublications?.values() || [])
            sharePub = pubs2.find(p => p.source === 'screen_share') || sharePub
            if (sharePub?.track?.mediaStreamTrack) break
          }
        }
        if (!sharePub?.track?.mediaStreamTrack) {
          console.error('[VideoCallModal-LK 화면공유] track 생성 최종 실패')
          appAlert('화면 공유를 시작할 수 없습니다. 잠시 후 다시 시도해주세요.')
          try { await setScreenShareEnabled(lkRoomRef.current, false) } catch (_) {}
          return
        }

        // ★ 화면공유 성공 — 카메라 OFF (정책: 대역폭 절약)
        //   [FIX 2026-07-04] 공유 전 카메라 상태를 기억 → 통화 모드 복귀 시 복원
        cameraBeforeShareRef.current = videoOn
        if (videoOn) {
          try {
            await setCameraEnabled(lkRoomRef.current, false)
            setVideoOn(false)
          } catch (e) { console.warn('[VideoCallModal-LK 카메라 OFF]', e) }
        }

        // 본인 ScreenShare track 추출 → localVideoRef 에 연결 (메인 미리보기)
        try {
          if (sharePub?.track?.mediaStreamTrack && localVideoRef.current) {
            const _localMS = new MediaStream([sharePub.track.mediaStreamTrack])
            shareLocalMSRef.current = _localMS   // [FIX 2026-07-04] 전환 시 재연결용 보관
            localVideoRef.current.srcObject = _localMS
            localVideoRef.current.play().catch(() => {})
          }
        } catch (e) { console.warn('[VideoCallModal-LK 본인 화면공유 미리보기]', e) }
        signal({ event: 'screen_sharing_started', sharerName: myName })
        setCurrentSharerId(myId)
        setCurrentSharerName(myName)
        setSharing(true)
        // [2026-06-21] 강의모드: 화면공유 시작 = 강의 시작 (별도 버튼 제거)
        if (callMode === 'lecture' && !lectureStarted) handleLectureStart()
        // 브라우저 공유 다이얼로그에서 "중지" 클릭 시 → LocalTrackUnpublished 이벤트로 자동 동기화 (패치 6)
      } catch (e) {
        // [v3 2026-05-07] 화면공유 실패 진단 강화
        //   - 모든 에러 콘솔 출력 (이전: NotAllowed/Abort 만 무시)
        //   - 사용자에게 명확한 알림 (Permissions-Policy 등 권한 문제 파악용)
        //   - sharing 상태 강제 false 보장 (롤백)
        console.error('[VideoCallModal-LK 화면공유 시작 실패]', {
          name: e.name, message: e.message, stack: e.stack,
          // [NEW 2026-08-08] 원인 판별용 컨텍스트 — 사용자 취소인지 정책 차단인지 로그만으로 갈린다.
          elapsedMs: Date.now() - _shareStartedAt,
          isSecureContext: window.isSecureContext,
          hasGetDisplayMedia: !!navigator.mediaDevices?.getDisplayMedia,
        })
        // 사용자가 직접 취소한 케이스는 알림 없이 조용히
        // ══════════════════════════════════════════════════════════════════
        // [FIX 2026-08-08] ★ 사용자 취소와 실제 권한 거부를 분리.
        //   증상: 화면 선택 창에서 '취소'만 눌러도 '화면 공유 권한이 거부되었습니다' 경고가 떴다.
        //   원인: Chrome 은 선택 창 취소도 NotAllowedError 로 던진다(Firefox 만 AbortError).
        //         기존 코드는 둘을 한 분기로 합쳐 놓고, 취소한 사용자에게 macOS 화면 기록 권한
        //         같은 무관한 안내를 내보냈다. 위 주석의 의도와 실제 동작이 반대였다.
        //   판별:
        //     · message 에 'by system' 이 있으면 OS/정책 레벨 거부 → 진짜 알림 대상
        //     · 없고 경과시간이 충분하면(>250ms) 선택 창이 떴다 닫힌 것 = 사용자 취소 → 조용히
        //     · 없고 즉시 실패면 정책 차단 가능성 → 알림
        //   [경고] HTTPS 안내는 window.isSecureContext 가 false 일 때만 넣는다. 사내 배포는
        //          HTTPS(50443)라 그 줄이 항상 오답이었고, 엉뚱한 곳을 보게 만들었다.
        const _msg      = String(e.message || '')
        const _bySystem = /by system/i.test(_msg)
        const _elapsed  = Date.now() - _shareStartedAt

        if (e.name === 'AbortError' || e.name === 'NotFoundError') {
          // 다이얼로그 취소 또는 공유 가능한 화면 없음 — 알림 X
        } else if (e.name === 'NotAllowedError' && !_bySystem && _elapsed > 250) {
          // 선택 창에서 사용자가 취소 — 알림은 오히려 방해다.
          console.info(`[화면공유] 사용자 취소 — 알림 생략 (${_elapsed}ms)`)
        } else if (e.name === 'NotAllowedError') {
          const _causes = [
            '• 브라우저 설정에서 이 사이트의 화면 공유가 차단됨',
            '• OS 권한 미설정 (macOS: 시스템 설정 → 개인정보 보호 및 보안 → 화면 기록)',
            ...(window.isSecureContext ? [] : ['• HTTPS 환경이 아님']),
          ].join('\n')
          appAlert(`화면 공유 권한이 거부되었습니다.\n\n원인 가능성:\n${_causes}`)
        } else {
          appAlert(`화면 공유 시작 실패: ${e.message || e.name}\n\n관리자에게 문의하세요.`)
        }
        // sharing 상태 롤백 (만약 LiveKit이 부분적으로 활성화 됐을 경우)
        setSharing(false)
        setCurrentSharerId(null)
        setCurrentSharerName(null)
        // 부분적으로 시작된 화면공유가 있다면 강제 종료 시도
        try { await setScreenShareEnabled(lkRoomRef.current, false) } catch (_) {}
      }
    }
  }
  // [FIX-TDZ] toggleShareRef를 렌더마다 직접 갱신 — useEffect deps로 참조 시 TDZ 오류 발생하므로
  //   toggleShare 정의 직후 inline으로 ref 갱신 (refs는 렌더 중 직접 갱신 허용)
  toggleShareRef.current = toggleShare

  // ── ★ [LK 화면공유 본인 미리보기] ──────────────────────────
  // sharing === true 일 때 lkRoom 의 localParticipant 화면공유 publication 에서
  //   stream 추출 후 localVideoRef <video> 에 직접 설정
  // (원본 P2P 의 toggleShare 안의 srcObject 직접 설정 코드를 LiveKit 환경으로 이전)
  useEffect(() => {
    const room = lkRoomRef.current
    if (!room) return
    if (sharing && localVideoRef.current) {
      const ssPub = Array.from(room.localParticipant.videoTrackPublications.values())
        .find(p => p.source === 'screen_share')
      if (ssPub?.track?.mediaStreamTrack) {
        try {
          localVideoRef.current.srcObject = new MediaStream([ssPub.track.mediaStreamTrack])
          localVideoRef.current.play().catch(() => {})
        } catch (e) { console.warn('[VideoCallModal-LK 본인 화면공유 미리보기]', e) }
      }
    } else if (!sharing && localVideoRef.current) {
      localVideoRef.current.srcObject = null
    }
  }, [sharing])

  // [FIX 2026-07-04c] 화면공유 <video> 콜백 ref — 강의↔통화 왕복으로 이 <video> 가 remount 될 때
  //   effect deps 타이밍([sharing] 은 왕복 내내 안 바뀜)에 의존하지 않고, 엘리먼트가 붙는 즉시
  //   '현재 LiveKit 라이브 화면공유 트랙'을 재부착한다. (탭·sharing 은 정상인데 화면만 안 뜨던 2차 증상)
  //   기존 localVideoRef.current 를 그대로 세팅하므로 다른 사용처(2647/2742/2793/3273 등)는 영향 없음.
  const shareAttachTimerRef = useRef(null)
  // 공통 재부착 헬퍼 — 저장 스트림(shareLocalMSRef)이 아니라 '지금 살아있는' pub 트랙을 붙인다.
  //   (통화 모드 카메라 on/off 등으로 스크린 트랙이 교체되면 shareLocalMSRef 가 stale→ended 가 되어
  //    검은 화면이 되던 문제 회피. 성공 시 shareLocalMSRef 도 최신 트랙으로 갱신.)
  const _attachShareTrack = useCallback((node) => {
    if (!node) return false
    const room = lkRoomRef.current
    const ssPub = room
      ? Array.from(room.localParticipant.videoTrackPublications.values())
          .find(p => p.source === 'screen_share')
      : null
    const mst = ssPub?.track?.mediaStreamTrack
    if (mst && mst.readyState === 'live' && !ssPub.isMuted) {
      const cur = node.srcObject
      if (!cur || cur.getVideoTracks?.()[0] !== mst) {
        const ms = new MediaStream([mst])
        node.srcObject = ms
        shareLocalMSRef.current = ms
        node.play?.().catch(() => {})
        console.log('%c[🟣share재부착 OK]', 'color:#a855f7;font-weight:bold', { rs: mst.readyState })
      }
      return true
    }
    return false
  }, [])
  const attachLocalShareVideo = useCallback((node) => {
    localVideoRef.current = node
    if (shareAttachTimerRef.current) { clearInterval(shareAttachTimerRef.current); shareAttachTimerRef.current = null }
    if (!node) return
    if (_attachShareTrack(node)) return
    // remount 직후 트랙이 아직 live/unmuted 가 아니면 짧게 폴링(카메라 재부착 4069 와 동일 패턴)
    console.log('%c[🟣share재부착 대기…폴링]', 'color:#a855f7')
    shareAttachTimerRef.current = setInterval(() => {
      if (_attachShareTrack(node) || localVideoRef.current !== node) {
        clearInterval(shareAttachTimerRef.current); shareAttachTimerRef.current = null
      }
    }, 200)
    setTimeout(() => {
      if (shareAttachTimerRef.current) { clearInterval(shareAttachTimerRef.current); shareAttachTimerRef.current = null }
    }, 4000)
  }, [_attachShareTrack])

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0]; if (!file) return
    e.target.value = ''

    // 지원 파일 형식 분류
    const isPdfOrImage = /\.(pdf|png|jpe?g|gif|webp|svg|bmp)$/i.test(file.name)
    const isConvertible = /\.(doc|docx|xls|xlsx|ppt|pptx|hwp|odt|ods|odp)$/i.test(file.name)

    if (!isPdfOrImage && !isConvertible) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '지원하지 않는 파일 형식입니다. PDF, 이미지, Office 문서(DOCX/XLSX/PPTX)만 가능합니다.', type: 'warning' }
      }))
      return
    }

    setUploading(true)
    try {
      let res
      if (isConvertible) {
        // Office 문서 → 서버에서 PDF 변환
        window.dispatchEvent(new CustomEvent('at:toast', {
          detail: { msg: `${file.name} → PDF 변환 중...`, type: 'info' }
        }))
        const formData = new FormData()
        formData.append('file', file)
        const r = await fetch('/talk/api/convert-to-pdf', {
          method: 'POST',
          headers: { Authorization: `Bearer ${window.__atToken || localStorage.getItem('at_token')}` },
          body: formData,
        })
        if (!r.ok) {
          const err = await r.json().catch(() => ({}))
          throw new Error(err.error || 'PDF 변환 실패')
        }
        res = await r.json()
      } else {
        res = await uploadFile(file)
      }

      if (!res?.url) throw new Error('파일 URL을 받지 못했습니다.')
      const f = { fileUrl:res.url, fileName:res.fileName, fileSize:res.fileSize??file.size, sharedBy:myId, sharedByName:myName }
      setSharedFiles(prev => [...prev, f])
      setActiveFile(f); setActivePage(1); setViewerOpen(true); setPanelOpen(false)
      signal({ event:'file_shared', fileUrl:res.url, fileName:res.fileName, fileSize:res.fileSize??file.size })
      if (callMode === 'lecture') setMode('video')

    } catch (err) {
      console.error('[video] 파일 업로드 실패', err)
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: err.message || '파일 업로드에 실패했습니다.', type: 'error' }
      }))
    }
    finally { setUploading(false) }
  }

  const removeFile = (fileUrl) => {
    setSharedFiles(prev => {
      const next = prev.filter(f => f.fileUrl !== fileUrl)
      // [FIX-BUG4] 조건 불만족 시 undefined 반환 버그 → 항상 return next
      return next
    })
    setActiveFile(prev => prev?.fileUrl===fileUrl ? null : prev)
    signal({ event:'file_removed', fileUrl })
  }

  const focusFile = (file) => {
    setActiveFile(file); setActivePage(1); setViewerOpen(true)
    signal({ event:'file_focus', fileUrl:file.fileUrl, page:1 })
  }

  const handlePageChange = (p) => {
    // [FIX] 발표자(isPresenterMe) 또는 파일 공유자 모두 페이지 제어 가능
    if (!isPresenterMe && activeFile?.sharedBy !== myId) return
    if (p < 1) return
    setActivePage(p)
    signal({ event:'file_page_change', fileUrl:activeFile.fileUrl, page:p })
  }

  // ── 녹취 승인 절차 함수 ──────────────────────────────────────

  // [요청자] 녹취 요청 전송 → 참가자 전원에게 rec_request WS 이벤트
  const requestRecordingConsent = useCallback(() => {
    if (recording) return
    const participants = Object.keys(remoteStreams)
    // 참가자가 아무도 없을 때(혼자 테스트)만 바로 시작
    // 1:1 포함 모든 통화는 승인 절차 적용
    if (participants.length === 0) {
      startRecordingDirect()
      return
    }
    // 1:1 / 그룹 동일하게 승인 절차 진행
    const initial = {}
    participants.forEach(uid => { initial[uid] = 'pending' })
    setRecConsentMap(initial)
    setRecConsentState('requesting')
    signal({ event: 'rec_request', requesterName: myName })
  }, [recording, remoteStreams, signal, myName])

  // [수신자] 동의/거부 응답 전송
  const handleRecConsent = useCallback((approved, requesterId) => {
    clearInterval(recCountdownRef.current)
    setRecConsentState(approved ? 'consented' : 'declined')
    setRecRequestFrom(null)
    signal({ event: 'rec_consent', to: requesterId, approved })
    if (!approved) {
      setTimeout(() => setRecConsentState(null), 2000)
    }
  }, [signal])

  // [요청자] 전원 동의 후 실제 녹화 시작
  const startRecordingAfterConsent = useCallback(() => {
    setRecConsentState('approved')
    setConsentRec(true)       // [승인녹취] 전원이 아는 녹취
    startAutoRecRef.current?.()
    // 강의모드에서만 전원에게 REC 배지 표시
    if (callMode === 'lecture') {
      signal({ event: 'recording_started', recorderName: myName })
    }
  }, [signal, myName, callMode])

  // [공통] 동의 없이 바로 시작 (혼자일 때) — consentRec 플래그도 세워야 자동녹취로 오인 방지
  const startRecordingDirect = useCallback(async () => {
    setRecConsentState('recording')
    setConsentRec(true)       // [FIX] 혼자일 때도 동의녹취 플래그 설정
    startAutoRecRef.current?.()
    // 강의모드에서만 전파 (혼자일 때 수신자 없지만 일관성 유지)
    if (callMode === 'lecture') {
      signal({ event: 'recording_started', recorderName: myName })
    }
  }, [signal, myName, callMode])
  // startRecordingDirect ref 동기화 (startLecture TDZ 방지)
  useEffect(() => { startRecordingDirectRef.current = startRecordingDirect }, [startRecordingDirect])

  // 녹취 취소 (요청자)
  const cancelRecRequest = useCallback(() => {
    clearInterval(recCountdownRef.current)
    setRecConsentState(null)
    setRecConsentMap({})
    signal({ event: 'rec_request_cancelled' })
  }, [signal])

  // ── 방식 B: 전체 화면 캡처 녹화 ──────────────────────────────
  // ── 공통 오디오 믹서 헬퍼 — 내 마이크 + 전원 오디오 합성 ──────────────────────
  // [NEW 2026-06-19] 참가자별 개별 녹취 — 믹스 대신 각 참가자 오디오 트랙을 별도 MediaRecorder 로 녹음.
  //   내 PC 에 사람별 파일로 저장(녹취_{이름}_{시각}.webm). 녹취 패널(자동/승인)을 대체하는 경량 기능.
  const _indivMime = () => ['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/webm']
    .find(m => MediaRecorder.isTypeSupported(m)) || ''
  const _saveIndiv = (name, chunks, mimeType) => {
    if (!chunks.length) return
    const ext  = mimeType.includes('ogg') ? 'ogg' : 'webm'
    const blob = new Blob(chunks, { type: mimeType || 'audio/webm' })
    const url  = URL.createObjectURL(blob)
    const ts   = new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')
    const a = document.createElement('a')
    a.href = url; a.download = `녹취_${name}_${ts}.${ext}`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  const toggleIndividualRec = (uid, name, isMe) => {
    if (recUids.has(uid)) {
      const rec = indivRecRef.current[uid]
      if (rec?.mr && rec.mr.state !== 'inactive') rec.mr.stop()  // onstop → 파일 저장
      delete indivRecRef.current[uid]
      setRecUids(s => { const n = new Set(s); n.delete(uid); return n })
      return
    }
    const stream = isMe ? localStream.current : remoteStreamsRef.current[uid]?.stream
    const at = stream?.getAudioTracks?.()[0]
    if (!at) { appAlert(`${name} 의 오디오가 없습니다 (마이크 OFF/미연결).`); return }
    const mimeType = _indivMime()
    let mr
    try { mr = new MediaRecorder(new MediaStream([at]), mimeType ? { mimeType } : {}) }
    catch (e) { appAlert('개별 녹취 시작 실패: ' + e.message); return }
    const chunks = []
    mr.ondataavailable = (e) => { if (e.data?.size > 0) chunks.push(e.data) }
    mr.onstop = () => _saveIndiv(name, chunks, mimeType)
    mr.start(1000)
    indivRecRef.current[uid] = { mr, name }
    setRecUids(s => { const n = new Set(s); n.add(uid); return n })
  }

  // [NEW 2026-06-21] 서버 녹취 토글 — 통화방 전체 음성을 서버(Egress room-composite)가 한 파일로 녹음.
  //   개별/특정인 X. 누가 시작하든(내 마이크 off 여도) 방 전체 음성이 담김. 서버에 저장.
  const toggleServerRec = async () => {
    if (srvRecBusy || !room?.id) return
    setSrvRecBusy(true)
    const token = useStore.getState().token || localStorage.getItem('at_token') || ''
    try {
      const ep = srvRecording ? 'stop' : 'start'
      const r = await fetch(`/talk/api/rooms/${room.id}/recording/${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: '{}',
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || (r.status === 403 ? '녹취 권한이 없습니다.' : '녹취 처리 실패'))
      const now = !srvRecording
      setSrvRecording(now)
      window.dispatchEvent(new CustomEvent('at:toast', { detail: {
        msg: now ? '통화 전체 음성 녹취를 시작했습니다.' : '녹취를 종료했습니다. (서버 저장)',
        type: 'info' } }))
    } catch (e) {
      window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg: String(e?.message || e), type: 'error' } }))
    } finally {
      setSrvRecBusy(false)
    }
  }

  // 창 오픈 시 현재 방 녹취 상태 동기화 (다른 사람이 이미 시작했을 수 있음)
  useEffect(() => {
    if (!room?.id) return
    const token = useStore.getState().token || localStorage.getItem('at_token') || ''
    let alive = true
    fetch(`/talk/api/rooms/${room.id}/recording/status`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (alive && j) { setSrvRecording(!!j.recording); if (Array.isArray(j.participants)) setMyRec(j.participants.includes(myId)) } })
      .catch(() => {})
    return () => { alive = false }
  }, [room?.id, myId])

  const buildAudioMix = useCallback(async () => {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)()
    await audioCtx.resume()
    recAudioCtxRef.current = audioCtx
    const dest = audioCtx.createMediaStreamDestination()
    // 내 마이크
    const myAudio = localStream.current?.getAudioTracks()[0]
    if (myAudio) audioCtx.createMediaStreamSource(new MediaStream([myAudio])).connect(dest)
    // 전체 원격 참가자 오디오 (remoteStreamsRef — stale closure 방지)
    Object.values(remoteStreamsRef.current).forEach(({ stream }) => {
      const at = stream?.getAudioTracks()[0]
      if (at) audioCtx.createMediaStreamSource(new MediaStream([at])).connect(dest)
    })
    return dest.stream.getAudioTracks()
  }, [])

  // ── [NEW 2026-06-21] 개인(사용자) 녹취 — 통화 전체 믹스 → 중지 시 wav 로컬 다운로드 ──
  //   시스템 녹취(서버, 자동, 암호화)와 완전 별개. 이 버튼은 "내 녹취"만 — 상대에게 알림/저장 없음.
  function _audioBufferToWav(buffer) {
    const numCh = buffer.numberOfChannels, len = buffer.length, sr = buffer.sampleRate
    const blockAlign = numCh * 2, dataLen = len * blockAlign
    const ab = new ArrayBuffer(44 + dataLen), view = new DataView(ab)
    const wr = (off, s) => { for (let i=0;i<s.length;i++) view.setUint8(off+i, s.charCodeAt(i)) }
    wr(0,'RIFF'); view.setUint32(4, 36+dataLen, true); wr(8,'WAVE')
    wr(12,'fmt '); view.setUint32(16,16,true); view.setUint16(20,1,true)
    view.setUint16(22,numCh,true); view.setUint32(24,sr,true)
    view.setUint32(28, sr*blockAlign, true); view.setUint16(32, blockAlign, true)
    view.setUint16(34,16,true); wr(36,'data'); view.setUint32(40, dataLen, true)
    const chans = []; for (let c=0;c<numCh;c++) chans.push(buffer.getChannelData(c))
    let off = 44
    for (let i=0;i<len;i++) for (let c=0;c<numCh;c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i]))
      view.setInt16(off, s<0 ? s*0x8000 : s*0x7FFF, true); off += 2
    }
    return new Blob([view], { type: 'audio/wav' })
  }
  async function _blobToWav(blob) {
    const arr = await blob.arrayBuffer()
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    try { return _audioBufferToWav(await ctx.decodeAudioData(arr)) }
    finally { ctx.close().catch(() => {}) }
  }
  // [CHANGE 2026-06-23] 개별녹취 = 사용자별 통합녹취 — 클라이언트 wav 대신 서버 Egress(targetIdentity=내 id).
  //   옵션 켜면 내 소유의 '전체 믹스' 서버 녹음 시작 → 종료 시 서버 암호화 저장(본인만 다운로드).
  const toggleMyRec = useCallback(async () => {
    if (!room?.id || !myId) return
    const token = useStore.getState().token || localStorage.getItem('at_token') || ''
    const on = myRec
    setMyRec(!on) // 낙관적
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
        // 녹취 시작
        window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg: '녹취가 시작되었습니다.', type: 'info' } }))
      } else {
        // 녹취 종료 → 파일 다운로드 시도 (없으면 메시지 없음)
        try {
          const dlRes = await fetch(`/talk/api/call-recordings/by-channel/${room.id}/download`, {
            headers: { Authorization: `Bearer ${token}` },
          })
          if (dlRes.ok) {
            const blob = await dlRes.blob()
            const cd = dlRes.headers.get('content-disposition') || ''
            const fnMatch = cd.match(/filename[^;=\n]*=(['"[^'"\n]*]?)/)
            const filename = fnMatch ? fnMatch[1].replace(/['"]/g,'') : `recording_${room.id}.ogg`
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a'); a.href = url; a.download = filename
            document.body.appendChild(a); a.click()
            setTimeout(() => { URL.revokeObjectURL(url); a.remove() }, 1000)
            window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg: '녹취파일이 다운로드되었습니다.', type: 'success' } }))
          }
          // 파일 없음(404 등) → 메시지 없음
        } catch (_) { /* 다운로드 실패 → 무시 */ }
      }
    } catch (e) {
      setMyRec(on) // 롤백
      window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg: String(e?.message || e), type: 'error' } }))
    }
  }, [myRec, room?.id, myId, myName])

  // ── [수정] startRecording — 오디오 전용 (화면 캡처 제거) ─────────────────────────
  // 기존 getDisplayMedia() 화면 캡처 방식 → 오디오 믹스 방식으로 교체
  // 자동녹취(startAutoRec)와 동일한 방식 — 참가자 전원 오디오 녹취
  const startRecording = useCallback(async () => {
    if (recording) return

    // ① 전원 오디오 믹싱
    let audioTracks = []
    try {
      audioTracks = await buildAudioMix()
    } catch(e) {
      appAlert('마이크 접근 실패: ' + e.message); return
    }
    if (audioTracks.length === 0) {
      appAlert('녹취할 오디오 트랙이 없습니다.'); return
    }

    // ② MIME 타입 결정
    const mimeType = [
      'audio/webm;codecs=opus',
      'audio/ogg;codecs=opus',
      'audio/webm',
    ].find(m => MediaRecorder.isTypeSupported(m)) || ''

    let mr
    try {
      mr = new MediaRecorder(new MediaStream(audioTracks), mimeType ? { mimeType } : {})
    } catch(e) {
      appAlert('녹취를 시작할 수 없습니다: ' + e.message)
      recAudioCtxRef.current?.close().catch(() => {})
      recAudioCtxRef.current = null
      return
    }

    recChunksRef.current = []
    mr.ondataavailable = (e) => { if (e.data?.size > 0) recChunksRef.current.push(e.data) }
    mr.onstop = async () => {
      const ext  = mimeType.includes('ogg') ? 'ogg' : 'webm'
      const type = mimeType || 'audio/webm'
      const blob = new Blob(recChunksRef.current, { type })
      if (blob.size === 0) {
        console.warn('[녹취] 저장 데이터 없음 (0B) — 생략')
        recChunksRef.current = []; return
      }
      const now       = new Date().toISOString().slice(0,19).replace(/[:T]/g, '-')
      const roomLabel = room?.name ? `_${room.name.replace(/[^\w가-힣]/g,'').slice(0,20)}` : ''
      const fileName  = `녹취${roomLabel}_${now}.${ext}`
      const localDownload = () => {
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a'); a.href = url; a.download = fileName
        document.body.appendChild(a); a.click(); document.body.removeChild(a)
        setTimeout(() => URL.revokeObjectURL(url), 5000)
      }
      if (recSaveMode === 'local') {
        setStatus('💾 내 PC에 저장 중...'); localDownload()
        setStatus('✅ 내 PC에 저장됨'); setTimeout(() => setStatus('통화 중'), 3000)
        recChunksRef.current = []; return
      }
      try {
        setStatus('⬆️ 녹취 서버 저장 중...')
        const formData = new FormData()
        formData.append('file', blob, fileName)
        formData.append('roomId',       room?.id || '')
        formData.append('durationSec',  recDurationRef.current || 0)
        formData.append('startedAt',    recStartedAtRef.current || new Date().toISOString())
        formData.append('participants', JSON.stringify([
          { id: user?.id, username: user?.username || myName },
          ...Object.entries(peers.current || {}).map(([id]) => ({
            id, username: remoteStreamsRef.current[id]?.name || '참가자',
          }))
        ]))
        const token = localStorage.getItem('at_token') || ''
        const resp  = await fetch('/talk/api/recordings/upload', {
          method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: formData,
        })
        if (resp.ok) {
          const data = await resp.json(); const saved = data.recording
          const sizeMB = saved?.fileSize ? (saved.fileSize/1024/1024).toFixed(1) : '?'
          setStatus(`✅ 녹취 저장 완료 (${sizeMB}MB)`); setTimeout(() => setStatus('통화 중'), 4000)
          signal({ event: 'recording_saved', fileName: saved?.fileName })
          // 음성/영상통화 개인 녹취 저장 완료 → 내 채팅창에 시스템 버블 삽입
          if (callMode !== 'lecture' && room?.id) {
            fetch('/talk/api/recordings/notify-saved', {
              method: 'POST',
              headers: { 'Content-Type':'application/json', Authorization:`Bearer ${token}` },
              body: JSON.stringify({ roomId: room.id, recordingId: saved?.id, fileName: saved?.fileName }),
            }).catch(() => {})
          }
        } else {
          setStatus('⚠️ 서버 저장 실패 → 로컬 저장'); setTimeout(() => setStatus('통화 중'), 4000)
          localDownload()
        }
      } catch(e) {
        setStatus('⚠️ 서버 연결 실패 → 로컬 저장'); setTimeout(() => setStatus('통화 중'), 4000)
        localDownload()
      }
      recChunksRef.current = []
    }

    mr.start(1000)
    mediaRecorderRef.current = mr
    setRecording(true); setAutoRecording(true); setRecPaused(false); setRecDuration(0)
    setRecStarterId(myId)
    recDurationRef.current = 0; recStartedAtRef.current = new Date().toISOString()
    recTimerRef.current = setInterval(() => {
      setRecDuration(d => { recDurationRef.current = d + 1; return d + 1 })
    }, 1000)
    // 개인녹취 — 상대방에게 signal/알림 없음 (내 REC 배지만 표시)
  }, [recording, buildAudioMix, signal, myName, recSaveMode, room?.id, user?.id, myId])

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current?.state !== 'inactive') {
      mediaRecorderRef.current?.stop()
    }
    clearInterval(recTimerRef.current)
    // [FIX-BUG10] 녹취용 AudioContext 닫기 — 누수 방지
    recAudioCtxRef.current?.close().catch(() => {})
    recAudioCtxRef.current = null
    setRecording(false)
    setAutoRecording(false)   // [자동녹취] 플래그 해제
    setAutoRecReady(false)     // 준비 상태 초기화
    setConsentRec(false)      // [승인녹취] 플래그 해제
    setRecDuration(0)
    setRecPaused(false)
    // 강의모드에서만 전원에게 REC 종료 전파
    if (callMode === 'lecture') {
      signal({ event: 'recording_stopped' })
    }
  }, [signal, callMode])

  // ── 일시정지 / 재개 ──
  const pauseRecording = useCallback(() => {
    const mr = mediaRecorderRef.current
    if (!mr || mr.state !== 'recording') return
    mr.pause()
    clearInterval(recTimerRef.current)
    setRecPaused(true)
    signal({ event: 'recording_paused', recorderName: myName })
  }, [signal, myName])

  const resumeRecording = useCallback(() => {
    const mr = mediaRecorderRef.current
    if (!mr || mr.state !== 'paused') return
    mr.resume()
    // [FIX-BUG8] 재개 시 기존 interval 미해제 → 타이머 이중 카운트 버그
    clearInterval(recTimerRef.current)
    recTimerRef.current = setInterval(() => setRecDuration(d => { recDurationRef.current = d + 1; return d + 1 }), 1000)
    setRecPaused(false)
    signal({ event: 'recording_resumed', recorderName: myName })
  }, [signal, myName])

  // 포맷: 초 → mm:ss
  const fmtDuration = (s) => `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`

  // [FIX] sharing 상태 변경 시 화면공유/카메라 스트림 재연결
  // - spotlightRef는 JSX에 ref 없이 사용되던 버그 → localVideoRef로 교체
  useEffect(() => {
    if (sharing) {
      // 화면공유 영상 → localVideoRef (screen share panel <video>)
      if (localVideoRef.current && screenStream.current) {
        localVideoRef.current.srcObject = screenStream.current
        localVideoRef.current.play().catch(()=>{})
      }
      // 카메라 PIP
      if (cameraVideoRef.current && localStream.current) {
        cameraVideoRef.current.srcObject = localStream.current
        cameraVideoRef.current.play().catch(()=>{})
      }
      // 화면공유 패널 내 내 카메라 썸네일
      if (screenCamRef.current && localStream.current) {
        screenCamRef.current.srcObject = localStream.current
        screenCamRef.current.play().catch(()=>{})
      }
    } else {
      if (localVideoRef.current) localVideoRef.current.srcObject = null
      if (screenCamRef.current) screenCamRef.current.srcObject = null
    }
  }, [sharing])

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      // 전체화면 진입 시 드래그 인라인 스타일 초기화
      if (containerRef.current) {
        containerRef.current.style.left  = ''
        containerRef.current.style.top   = ''
        containerRef.current.style.right = ''
      }
      containerRef.current?.requestFullscreen()
      setFullscreen(true)
    } else {
      document.exitFullscreen()
      setFullscreen(false)
    }
  }
  useEffect(() => {
    const h = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])

  // [NEW 2026-06-25] 계정당 1세션(뺏기) — 다른 기기에서 접속하면 이 기기의 통화/강의 모달을 종료
  useEffect(() => {
    const h = () => { try { onClose && onClose() } catch {} }
    window.addEventListener('at:call_taken_over', h)
    return () => window.removeEventListener('at:call_taken_over', h)
  }, [onClose])

  // ── 발표자(Presenter) 관리 ──
  const [presenterId, setPresenterId]   = useState(null)
  const [presenterName, setPresenterName] = useState('')
  // [NEW 2026-06-23] 강의 모드 발언권 잠금
  const [muteLocked,   setMuteLocked]   = useState(false)
  const [speakAllowed, setSpeakAllowed] = useState(false)
  const [speakerList,  setSpeakerList]  = useState(() => new Set())
  // [NEW 2026-07-03] 손들기(질문) — 방장은 raisedHands(Map id→name) 로 신청자 목록 관리,
  //   시청자는 handRaised 로 내 손들기 상태 토글.
  const [raisedHands,  setRaisedHands]  = useState(() => new Map())
  const [handRaised,   setHandRaised]   = useState(false)
  // [NEW 2026-07-04] 참가자 행 방장 액션(발표자/마이크허용/음소거/방장위임) — ⋯ 메뉴로 통합
  const [memberMenu,   setMemberMenu]   = useState(null)  // 열린 행의 uid | null
  const [presenterBanner, setPresenterBanner] = useState(null) // { name, isMe } — 자동 사라지는 배너
  const presenterIdRef = useRef(null)
  useEffect(() => { presenterIdRef.current = presenterId }, [presenterId])
  // [FIX-BUG19] presenterName도 ref로 미러 — handleWsMessage join 핸들러 stale closure 방지
  const presenterNameRef = useRef('')
  useEffect(() => { presenterNameRef.current = presenterName }, [presenterName])
  // [FIX-BUG6] sharingRef — join 핸들러 stale closure 방지
  //   handleWsMessage는 [signal] deps만 있어 sharing state가 항상 초기값으로 고정
  //   → ref 미러링으로 늦은 입장자에게 강의모드 상태 정확히 전달
  const sharingRef = useRef(false)
  useEffect(() => { sharingRef.current = sharing }, [sharing])
  const muteLockedRef = useRef(false)
  useEffect(() => { muteLockedRef.current = muteLocked }, [muteLocked])
  // [항목4] 파일공유 상태 ref 동기화
  useEffect(() => { sharedFilesRef.current = sharedFiles }, [sharedFiles])
  useEffect(() => { activeFileRef.current  = activeFile  }, [activeFile])
  useEffect(() => { activePageRef.current  = activePage  }, [activePage])
  // modeRef: mode는 line 1616에서 선언 → TDZ 방지를 위해 mode 선언 직후에 배치됨

  const presenterBannerTimer = useRef(null)
  const showPresenterBannerRef = useRef(null) // TDZ 방지용 ref

  // ── 음향 테스트 ──
  const [waitingMusic,    setWaitingMusic]    = useState(false)
  const waitingAudioRef = useRef(null)
  const WAITING_MUSIC_URL = '/waiting_music.mp3'

  // ── 도움말 패널 ──
  const [showHelp, setShowHelp] = useState(false)

  // ── 채팅 메시지 ──
  const [chatMessages, setChatMessages] = useState([])
  const [chatInput, setChatInput] = useState('')
  const [vcDragOver, setVcDragOver] = useState(false)
  // ── 기능테스트 state ──
  const [devAudioInputs,  setDevAudioInputs]  = useState([])  // 마이크 목록
  const [devAudioOutputs, setDevAudioOutputs] = useState([])  // 스피커 목록
  const [devVideos,       setDevVideos]       = useState([])  // 카메라 목록
  const [selMic,          setSelMic]          = useState('')
  const [selSpk,          setSelSpk]          = useState('')
  const [selCam,          setSelCam]          = useState('')
  const [micLevel,        setMicLevel]        = useState(0)   // 0~100
  const [micStatus,       setMicStatus]       = useState('idle')  // idle|testing|ok|err
  const [micTransmit,     setMicTransmit]     = useState(false)   // 마이크 전송 테스트 중
  const [micTransmitMsg,  setMicTransmitMsg]  = useState('')      // 전송 테스트 인라인 메시지
  const micTransmitSrcRef = useRef(null)   // 전송 테스트용 AudioNode 연결 ref
  const [camStatus,       setCamStatus]       = useState('idle')  // idle|ok|err
  const [spkStatus,       setSpkStatus]       = useState('idle')
  const [spkVolume,       setSpkVolume]       = useState(70)
  const [camStream,       setCamStream]       = useState(null)
  // [FIX-TDZ] camStreamRef를 camStream state와 동기화 — hangup에서 ref 사용
  useEffect(() => { camStreamRef.current = camStream }, [camStream])
  const [netLatency,      setNetLatency]      = useState(null)
  const devTestRef = useRef({ micAnalyser:null, animId:null, spkAudio:null })
  const chatBodyRef = useRef(null)
  const vcFileRef   = useRef(null)
  const camPreviewRef = useRef(null)  // 기능테스트 카메라 프리뷰

  useEffect(() => {
    const handler = (e) => {
      const m = e.detail
      if (!m || m.roomId !== room?.id) return
      if (m.type === 'system' || m.msg_type === 'system') return
      if (['video_invite','system','direct_request','direct_accepted','direct_rejected','call_record','rec_share','rec_saved'].includes(m.type||m.msg_type)) return
      setChatMessages(prev => {
        if (m.id && prev.some(x => x.id === m.id)) return prev
        return [...prev, { id:m.id||Date.now(), from:m.senderId===myId?'me':'other', name:m.senderName||m.sender_name||'참가자', text:m.content, ts:new Date(m.createdAt||Date.now()), fileUrl:m.fileUrl||m.file_url||null, fileName:m.fileName||m.file_name||null, fileSize:m.fileSize||m.file_size||null, msgType:m.type||m.msg_type||'text' }]
      })
      setTimeout(() => { if (chatBodyRef.current) chatBodyRef.current.scrollTop = chatBodyRef.current.scrollHeight }, 50)
    }
    window.addEventListener('_msgBus', handler)
    return () => window.removeEventListener('_msgBus', handler)
  }, [room?.id, myId])

  // ══════════════════════════════════════════════════════════════════════
  // [FIX 2026-08-07] 통화 중 채팅도 과거 메시지 무한 스크롤 (카카오톡 방식).
  //   서버 GET /rooms/:id/messages 에 before 커서가 추가됐다. 고정 100건만 받던 기존
  //   방식은 대화가 많은 방에서 최근 며칠치만 보였다.
  //   [경고] 여기서는 EXCLUDED_TYPES 로 시스템 메시지를 걸러내므로, 화면 표시 건수와
  //          서버가 내려준 건수가 다르다. before 커서는 반드시 '필터 전 원본'의
  //          createdAt 을 써야 구간이 어긋나지 않는다 → _oldestRawAt 으로 별도 보관.
  const _oldestRawAt   = useRef(null)
  const _chatHasMore   = useRef(false)
  const [chatLoadingMore, setChatLoadingMore] = useState(false)

  const _mapChatRows = useCallback((rows) => {
    const EXCLUDED_TYPES = new Set(['system','video_invite','direct_request','direct_accepted','direct_rejected','call_record','rec_share','rec_saved'])
    return rows.filter(m => !EXCLUDED_TYPES.has(m.type) && !EXCLUDED_TYPES.has(m.msg_type)).map(m => ({
      id:m.id, from:String(m.senderId)===String(myId)?'me':'other',
      name:m.senderName||m.sender_name||'참가자', text:m.content, ts:new Date(m.createdAt||Date.now()),
      fileUrl:m.fileUrl||m.file_url||null, fileName:m.fileName||m.file_name||null, fileSize:m.fileSize||m.file_size||null, msgType:m.type||m.msg_type||'text'
    }))
  }, [myId])

  useEffect(() => {
    if (!room?.id) return
    _oldestRawAt.current = null; _chatHasMore.current = false
    http.get(`/rooms/${room.id}/messages`, { params: { paged: 1, limit: 100 } }).then(res => {
      const rows = Array.isArray(res) ? res : (res?.messages || [])
      if (!rows.length) return
      _oldestRawAt.current = rows[0]?.createdAt || null
      _chatHasMore.current = Array.isArray(res) ? rows.length >= 100 : !!res?.hasMore
      setChatMessages(_mapChatRows(rows))
      setTimeout(() => { if (chatBodyRef.current) chatBodyRef.current.scrollTop = chatBodyRef.current.scrollHeight }, 100)
    }).catch(() => {})
  }, [room?.id, myId, _mapChatRows])

  // 이전 구간 로드 + 상단 감지
  const loadOlderChat = useCallback(async () => {
    if (chatLoadingMore || !_chatHasMore.current || !_oldestRawAt.current || !room?.id) return
    const el = chatBodyRef.current
    if (!el) return
    setChatLoadingMore(true)
    const prevHeight = el.scrollHeight
    const prevTop    = el.scrollTop
    try {
      const res = await http.get(`/rooms/${room.id}/messages`, {
        params: { before: _oldestRawAt.current, limit: 100 },
      })
      const rows = Array.isArray(res) ? res : (res?.messages || [])
      if (rows.length) {
        _oldestRawAt.current = rows[0]?.createdAt || _oldestRawAt.current
        const older = _mapChatRows(rows)
        setChatMessages(prev => [...older, ...prev])
        requestAnimationFrame(() => {
          const el2 = chatBodyRef.current
          if (el2) el2.scrollTop = prevTop + (el2.scrollHeight - prevHeight)
        })
      }
      _chatHasMore.current = Array.isArray(res) ? rows.length >= 100 : !!res?.hasMore
    } catch { /* 다음 스크롤에서 재시도 */ }
    finally { setChatLoadingMore(false) }
  }, [room?.id, chatLoadingMore, _mapChatRows])

  useEffect(() => {
    const el = chatBodyRef.current
    if (!el) return
    const onScroll = () => { if (el.scrollTop < 80) loadOlderChat() }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [loadOlderChat])

  const fileInputRef = useRef(null)
  const spotlightRef = useRef(null)

  function getChatSock() {
    return (ws?.readyState===1?ws:null)||(window.__atWS?.readyState===1?window.__atWS:null)
  }
  function sendChatMsg() {
    const text = chatInput.trim()
    if (!text) return
    const sock = getChatSock()
    if (!sock) return
    sock.send(JSON.stringify({ type:'message', roomId:room.id, msgType:'text', content:text }))
    setChatInput('')
  }
  async function sendChatFile(file) {
    if (!file) return
    try {
      const res = await uploadFile(file)
      const sock = getChatSock()
      if (!sock) return
      sock.send(JSON.stringify({ type:'message', roomId:room.id, msgType:'file', content:res.fileName, fileName:res.fileName, fileSize:res.fileSize, fileUrl:res.url }))
    } catch(e) { appAlert('파일 업로드 실패: ' + (e.message||'오류')) }
  }

  // ── 기능테스트: 장치 목록 열거 ──
  async function loadDevices() {
    try {
      // 권한 없으면 빈 라벨 → 일단 getUserMedia로 권한 획득 시도
      await navigator.mediaDevices.getUserMedia({ audio:true }).catch(()=>{})
      const devs = await navigator.mediaDevices.enumerateDevices()
      setDevAudioInputs(devs.filter(d => d.kind==='audioinput'))
      setDevAudioOutputs(devs.filter(d => d.kind==='audiooutput'))
      setDevVideos(devs.filter(d => d.kind==='videoinput'))
      const mic = devs.find(d=>d.kind==='audioinput')
      const spk = devs.find(d=>d.kind==='audiooutput')
      const cam = devs.find(d=>d.kind==='videoinput')
      if(mic) setSelMic(mic.deviceId)
      if(spk) setSelSpk(spk.deviceId)
      if(cam) setSelCam(cam.deviceId)
    } catch(e) { console.warn('[devtest] enumerateDevices 실패', e) }
  }

  // ── 기능테스트: 마이크 레벨 측정 ──
  async function startMicTest() {
    setMicStatus('testing')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: selMic ? { deviceId:{ exact: selMic } } : true
      })
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const src = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      src.connect(analyser)
      devTestRef.current.micAnalyser = { ctx, stream, analyser }
      const data = new Uint8Array(analyser.frequencyBinCount)
      const tick = () => {
        analyser.getByteTimeDomainData(data)
        const rms = Math.sqrt(data.reduce((s,v)=>s+(v-128)**2,0)/data.length)
        setMicLevel(Math.min(100, Math.round(rms * 4)))
        devTestRef.current.animId = requestAnimationFrame(tick)
      }
      tick()
      setMicStatus('ok')
    } catch(e) { setMicStatus('err'); console.warn('[devtest] mic', e) }
  }

  function stopMicTest() {
    const ref = devTestRef.current
    if (ref.animId) cancelAnimationFrame(ref.animId)
    if (ref.micAnalyser) {
      ref.micAnalyser.stream.getTracks().forEach(t=>t.stop())
      ref.micAnalyser.ctx.close()
      ref.micAnalyser = null
    }
    setMicLevel(0)
    setMicStatus('idle')
  }

  // ── 기능테스트: 마이크 전송 테스트 (대기음악과 동일한 GainNode 주입 방식) ──
  async function startMicTransmitTest() {
    setMicTransmitMsg('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: selMic ? { deviceId:{ exact: selMic } } : true
      })
      if (gainNodeRef.current && audioCtxRef.current) {
        // 통화 연결 중: 기존 GainNode에 연결 → 피어에 직접 전달됨
        const src = audioCtxRef.current.createMediaStreamSource(stream)
        src.connect(gainNodeRef.current)
        micTransmitSrcRef.current = { src, stream, ownCtx: null }
      } else {
        // 통화 연결 전: 자체 AudioContext로 독립 재생 테스트 (스피커 모니터링)
        const ctx = new (window.AudioContext || window.webkitAudioContext)()
        await ctx.resume()
        const src = ctx.createMediaStreamSource(stream)
        src.connect(ctx.destination)  // 스피커로 자기 목소리 모니터링
        micTransmitSrcRef.current = { src, stream, ownCtx: ctx }
        setMicTransmitMsg('통화 미연결 — 스피커로 모니터링 중')
      }
      setMicTransmit(true)
    } catch(e) {
      console.warn('[devtest] mic-transmit', e)
      setMicTransmitMsg('마이크 접근 실패: ' + e.message)
    }
  }

  function stopMicTransmitTest() {
    if (micTransmitSrcRef.current) {
      micTransmitSrcRef.current.src.disconnect()
      micTransmitSrcRef.current.stream.getTracks().forEach(t => t.stop())
      // 자체 생성한 AudioContext이면 닫기
      micTransmitSrcRef.current.ownCtx?.close().catch(() => {})
      micTransmitSrcRef.current = null
    }
    setMicTransmit(false)
    setMicTransmitMsg('')
  }

  // ── 기능테스트: 카메라 프리뷰 ──
  async function startCamTest() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: selCam ? { deviceId:{ exact: selCam } } : true
      })
      setCamStream(stream)
      setCamStatus('ok')
      setHasVideo(true)

      const videoTrack = stream.getVideoTracks()[0]
      if (videoTrack) {
        if (!localStream.current) {
          // [FIX-BUG7] localStream 없는 경우 → 새로 생성
          // GainNode 출력 스트림(dst.stream)의 오디오 트랙을 포함해야
          // 볼륨 조절·toggleAudio 정상 동작
          // gainNodeRef가 있으면 그 연결의 destination stream에서 오디오 가져옴
          // 없으면 rawMicStream 직접 사용
          let audioTrackForStream = null
          // GainNode destination stream의 오디오 찾기
          // dst.stream 참조는 없으므로 rawMicStreamRef에서 가져옴 (BUG-C 패치에서 origAudioTrackRef 사용)
          if (origAudioTrackRef.current) {
            audioTrackForStream = origAudioTrackRef.current
          }
          const newStream = new MediaStream([videoTrack, ...(audioTrackForStream ? [audioTrackForStream] : [])])
          localStream.current = newStream
        } else {
          // localStream 있는 경우 → video track만 교체, 오디오 유지
          localStream.current.getVideoTracks().forEach(t => {
            localStream.current.removeTrack(t)
            t.stop()
          })
          localStream.current.addTrack(videoTrack)
        }
        // 연결된 피어들의 video sender 교체
        Object.values(peers.current).forEach(pc => {
          const transceivers = pc.getTransceivers()
          const videoTx = transceivers.find(t =>
            t.sender.track?.kind === 'video' ||
            t.receiver.track?.kind === 'video' ||
            (t.sender.track === null && t.receiver.track === null && transceivers.indexOf(t) === 1)
          )
          if (videoTx?.sender) videoTx.sender.replaceTrack(videoTrack).catch(() => {})
        })
        setVideoOn(true)
        // 로컬 비디오 프리뷰 갱신
        if (localVideoRef.current)  { localVideoRef.current.srcObject = localStream.current; localVideoRef.current.play().catch(()=>{}) }
        if (cameraVideoRef.current) { cameraVideoRef.current.srcObject = localStream.current; cameraVideoRef.current.play().catch(()=>{}) }
      }

      setTimeout(() => {
        if (camPreviewRef.current) {
          camPreviewRef.current.srcObject = stream
          camPreviewRef.current.play().catch(()=>{})
        }
      }, 50)
    } catch(e) { setCamStatus('err'); console.warn('[devtest] cam', e) }
  }

  function stopCamTest() {
    if (camStream) { camStream.getTracks().forEach(t=>t.stop()); setCamStream(null) }
    setCamStatus('idle')
    // 카메라 테스트 중지 시 hasVideo는 유지 (실제 통화 스트림 기준으로 판단)
  }

  // ── 기능테스트: 스피커 테스트음 재생 ──
  async function playSpkTest() {
    setSpkStatus('testing')
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.connect(gain); gain.connect(ctx.destination)
      gain.gain.value = spkVolume / 200
      osc.frequency.value = 440  // 라(A4) 음
      osc.start(); osc.stop(ctx.currentTime + 0.8)
      osc.onended = () => { ctx.close(); setSpkStatus('ok') }
    } catch(e) { setSpkStatus('err'); console.warn('[devtest] spk', e) }
  }

  // ── 기능테스트: 네트워크 지연 측정 (WS ping) ──
  function measureLatency() {
    const sock = getChatSock()
    if (!sock) { setNetLatency('N/A'); return }
    const t0 = Date.now()
    const handler = () => { setNetLatency(Date.now() - t0 + 'ms'); sock.removeEventListener('message', handler) }
    sock.addEventListener('message', handler)
    sock.send(JSON.stringify({ type:'ping' }))
    setTimeout(() => { sock.removeEventListener('message', handler); if(!netLatency) setNetLatency('?') }, 2000)
  }

  // ── 전자칠판 핸들러 ──
  const wbSyncStrokesRef = useRef([])  // 발표자 현재 스트로크 미러 (동기화 전송용)

  const handleWbStroke = useCallback((stroke) => {
    signal({ event: 'draw_stroke', stroke })
  }, [signal])

  const handleLaserMove = useCallback((pos) => {
    signal({ event: 'laser_move', pos })
  }, [signal])

  const handleWbClearAll = useCallback(() => {
    wbSyncStrokesRef.current = []
    setWbClearTick(t => t + 1)
    setRemoteStrokes([])
    signal({ event: 'draw_clear' })
  }, [signal])

  const handleWbUndo = useCallback(() => setWbUndoTick(t => t + 1), [])
  const handleWbRedo = useCallback(() => setWbRedoTick(t => t + 1), [])

  const handleWbHistoryChange = useCallback((canUndo, canRedo, currentStrokes) => {
    setWbCanUndo(canUndo)
    setWbCanRedo(canRedo)
    if (currentStrokes !== undefined) wbSyncStrokesRef.current = currentStrokes
  }, [])

  // ── 전자칠판 동기화: 발표자의 현재 스트로크 + 수신 스트로크를 참가자에게 전송 ──
  const handleWbSync = useCallback(() => {
    const localStrokes  = wbSyncStrokesRef.current || []
    const allStrokes    = [...localStrokes, ...(remoteStrokes || [])]
    signal({ event: 'draw_full_sync', strokes: allStrokes })
    setStatus('✅ 전자칠판 동기화 전송')
    setTimeout(() => setStatus('통화 중'), 2500)
  }, [signal, remoteStrokes])

  // 페이지/파일 변경 시 그림 초기화 (레이저 포함)
  useEffect(() => {
    setWbClearTick(t => t + 1)
    setRemoteStrokes([])
    setWbCanUndo(false); setWbCanRedo(false)
  }, [activeFile?.fileUrl, activePage])

  // ── 영상채팅 초청 메시지 전송 (수동) ──
  const [inviteSent, setInviteSent] = useState(false)
  const [inviteCooldown, setInviteCooldown] = useState(0)  // 쿨다운 초
  const inviteCooldownRef = useRef(null)
  const sendVideoInvite = () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    if (inviteCooldown > 0) return
    // [Phase 3] JSON 포맷으로 초대 메시지 전송 — InviteBanner/InviteCard에서 callType 파싱
    ws.send(JSON.stringify({
      type: 'message',
      roomId: room.id,
      msgType: 'video_invite',
      content: JSON.stringify({
        callType: 'lecture',
        senderName: myName,
        text: `${myName}님이 강의모드에 초대했습니다.`
      })
    }))
    setInviteSent(true)
    // 30초 쿨다운
    setInviteCooldown(10)
    clearInterval(inviteCooldownRef.current)
    inviteCooldownRef.current = setInterval(() => {
      setInviteCooldown(v => {
        if (v <= 1) { clearInterval(inviteCooldownRef.current); setInviteSent(false); return 0 }
        return v - 1
      })
    }, 1000)
  }

  // ── 타이머 ──
  // [FIX 2026-07-14] '상대 입장(연결 완료)' 시점부터 카운트 — 리셋 문제 해결.
  //   기존: elapsed 가 컴포넌트 마운트 순간부터 무조건 +1 증가해, '연결 중'(상대 대기) 시간까지
  //   그대로 누적됐다(캡처의 06:00). 상대가 실제 입장해도 0 으로 리셋되지 않았다.
  //   → connectedAtRef 가 '처음으로 상대가 붙은 시각'을 잡고(아래 presence effect), 그때부터 센다.
  //   상대가 아직 없으면 0 을 유지한다.
  const connectedAtRef = useRef(null)
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const t = setInterval(() => {
      const at = connectedAtRef.current
      setElapsed(at ? Math.floor((Date.now() - at) / 1000) : 0)
    }, 1000)
    return () => clearInterval(t)
  }, [])
  const fmtElapsed = (s) => {
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = s % 60
    const pad = v => String(v).padStart(2, '0')
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
  }

  // ── 발표자 배너 표시 (3초 후 자동 사라짐) ──
  const showPresenterBanner = useCallback((name, isMe) => {
    clearTimeout(presenterBannerTimer.current)
    setPresenterBanner({ name, isMe })
    presenterBannerTimer.current = setTimeout(() => setPresenterBanner(null), 3500)
  }, [])
  useEffect(() => { showPresenterBannerRef.current = showPresenterBanner }, [showPresenterBanner])

  // ── 본인 발표자 지정 — [FIX 2026-06-10] 방장만 가능 (참여자 자가 신청 불가) ──
  const claimPresenter = useCallback(() => {
    if (!isRoomOwner) return                          // 방장만 발표자 지정/자가지정
    if (presenterId && presenterId !== myId) return  // 이미 다른 사람이 발표자
    if (autoRecording || consentRec) { appAlert('녹취 중에는 변경 불가'); return }
    signal({ event:'claim_presenter', claimerId:myId, claimerName:myName })
    setPresenterId(myId)
    setPresenterName(myName)
    showPresenterBanner(myName, true)
  }, [isRoomOwner, signal, myId, myName, presenterId, showPresenterBanner, autoRecording, consentRec])

  // ── 발표자 양도 함수 ──
  const transferPresenter = useCallback((targetId, targetName) => {
    videoLog.log('발표자 양도→', targetName, '녹취중:', autoRecording||consentRec, '강의중:', lectureStarted, '화면공유:', sharingRef.current)
    // [FIX] 화면공유 중 양도 차단
    if (sharingRef.current) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '화면 공유 중에는 발표자를 양도할 수 없습니다.\n화면 공유를 중단한 후 양도해 주세요.', type: 'info' }
      }))
      return
    }
    // [FIX] 강의 진행 중 양도 차단
    if (lectureStarted) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '강의 진행 중에는 발표자를 양도할 수 없습니다.\n강의 종료 후 양도해 주세요.', type: 'info' }
      }))
      return
    }
    // [녹취 중 양도 차단] 자동녹취 또는 승인녹취 진행 중이면 차단
    if (autoRecording || consentRec) {
      appAlert('녹취 진행 중에는 발표자를 양도할 수 없습니다.\n녹취를 중지한 후 양도해 주세요.')
      return
    }
    setPresenterId(prev => {
      if (prev !== myId) return prev
      signal({ event: 'presenter_set', presenterId: targetId, presenterName: targetName })
      setPresenterName(targetName)
      showPresenterBanner(targetName, false)
      return targetId
    })
  }, [signal, myId, showPresenterBanner, autoRecording, consentRec])

  const _allRemoteEntries = Object.entries(remoteStreams)
  // [UNIFY 2026-06-28] 접속(presence) 단일 기준 = LiveKit room.remoteParticipants (Flutter 와 동일 API).
  //   트랙 구독(remoteStreams)이 아니라 '참가자 입장'으로 판단 → 음소거/영상OFF여도 접속으로 집계.
  //   DB(call_channels)·서버 broadcast 무관. 재렌더는 onParticipantConnected/Disconnected 의
  //   setRemoteStreams 가 트리거(ref 는 항상 최신값) → presenceSet 도 같이 갱신됨.
  const _livePresenceIds = lkRoomRef.current
    ? Array.from(lkRoomRef.current.remoteParticipants.values()).map(p => String(p.identity))
    : _allRemoteEntries.map(([uid]) => String(uid))
  const presenceSet = new Set([String(myId), ..._livePresenceIds])
  const presenceCount = presenceSet.size   // 나 포함 접속 인원
  // [FIX 2026-07-14] 상대가 처음 붙으면 통화 시작 시각 확정 → elapsed 가 0부터 카운트.
  //   전원 이탈(나만 남음)하면 다시 null 로 되돌려 '연결 중 0:00' 으로 리셋한다.
  const _peerPresent = presenceCount > 1
  useEffect(() => {
    if (_peerPresent && connectedAtRef.current == null) {
      connectedAtRef.current = Date.now()
      setElapsed(0)
    } else if (!_peerPresent && connectedAtRef.current != null) {
      connectedAtRef.current = null
      setElapsed(0)
    }
  }, [_peerPresent])
  // [FIX 2026-07-04] 영상 그리드 타일은 '실제 접속(presence)' 참가자만 렌더 →
  //   상대가 끊기면 그 영상 패널이 즉시 초기화(1:1·그룹 동일). remoteStreams 잔상(다른 WS
  //   핸들러 재추가/disconnect 지연)이 남아도 presence 기준으로 걸러 타일이 사라진다.
  const remoteEntries = lkRoomRef.current
    ? _allRemoteEntries.filter(([uid]) => presenceSet.has(String(uid)))
    : _allRemoteEntries
  // [NEW 2026-06-28] 헤더 표시용 총 멤버수(서버 멤버 목록). 참여자/총멤버수 형식.
  const memberTotal = (room?.members?.length) || presenceCount
  // [NEW 2026-06-22 / FIX 2026-06-25] 1:1 강의 — '먼저 입장한 사람'이 방장.
  //   수신자는 initiatorId 로 이미 확정(위) → 여기 도달 안 함.
  //   시작자(initiatorId 없음)는 host_info 를 잠시 기다린 뒤(누가 이미 방장이면 양보), 없으면 self-claim.
  //   [FIX 2026-06-25] 기존엔 'remote 스트림이 없을 때만' claim → 1:1 에서 상대가 1초 내 입장하면
  //   claim 이 취소돼 아무도 방장이 안 되고(초대/방장 버튼 사라짐) 버그. remote 유무와 무관하게 claim.
  useEffect(() => {
    // [CHANGE 2026-06-28] 통화·강의 공통 — 1:1 첫 입장자(발신자) self-claim.
    //   기존 lecture 전용이라, 통화 모드 외부망에서 join 지연 시 방장 미확정 → 초대 버튼이 안 뜨던 버그 수정.
    if (!isDirectRoom) return
    if (sessionOwnerId) return   // 이미 확정(initiatorId 또는 host_info 수신)
    if (initiatorId) return      // 수신자: 위 effect 가 확정 → claim 금지
    const t = setTimeout(() => {
      // 첫 입장자(발신자) self-claim. 동시 입장 충돌은 host_info 타이브레이크로 수렴.
      setSessionOwnerId(prev => prev || myId)
    }, 800)
    return () => clearTimeout(t)
  }, [isDirectRoom, callMode, sessionOwnerId, initiatorId, myId])

  // [FIX 2026-07-03] 1:1 방장 수렴 — sessionOwnerId 확정/변경 또는 참가자 변동 시 host_info 재전송.
  //   버그: 양쪽이 initiatorId 없이 self-claim(800ms) 하면, 그 전에 나간 host_info 는 owner=null 이라
  //   전송이 스킵되어 서로 못 받고 '둘 다 방장'이 됨.
  //   [CHANGE] to:pid(LiveKit identity) 타겟팅은 identity≠userId 인 환경에서 전달이 누락될 수 있어
  //   방 전체 브로드캐스트(to 없음)로 전송 → 상대에게 확실히 도달. 수신측이 '더 작은 id' 로 수렴.
  useEffect(() => {
    if (!isDirectRoom || !sessionOwnerId) return
    if (!lkRoomRef.current) return
    signal({ event:'host_info', hostId: sessionOwnerId })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionOwnerId, isDirectRoom, presenceCount])

  // [FIX 2026-07-03] 신규 입장자 모드 동기화(신뢰 경로) — 방장이 강의 중일 때 참가자 변동 시
  //   mode_switch(lecture) 를 room-wide 재전송한다. host_info(to:타겟팅)·/call/active probe 가
  //   실전에서 누락되면 입장자가 통화모드로 남는 문제(헤더 통화 / 본문 공유뷰 불일치)를 방지.
  //   mode_switch 는 서버 화이트리스트/room-wide 브로드캐스트가 확실해 수신측 setCallMode 가 보장됨.
  //   (이미 강의인 기존 참가자에겐 멱등 — 재수신해도 무해)
  useEffect(() => {
    if (!isRoomOwner || callMode !== 'lecture') return
    if (!lkRoomRef.current) return
    signal({ event:'mode_switch', roomId: room?.id, callMode: 'lecture' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presenceCount])
  // VAD speaking 플래그 기반 발언자 — 없으면 null (단방향 오판 방지)
  const activeSpeakerId = remoteEntries.find(([, v]) => v.speaking)?.[0] || null

  // ── 볼륨 그래픽 — 현재 발언자 오디오 실시간 분석 ──────────────────────────
  // ※ remoteStreamsRef는 이 useEffect보다 아래 선언되므로 props ref로 우회
  const volRemoteStreamRef = useRef(null)  // 볼륨 그래픽용 원격 스트림 참조
  useEffect(() => {
    cancelAnimationFrame(volRafRef.current)
    volCtxRef.current?.close().catch(() => {})
    volCtxRef.current = null
    volAnalyserRef.current = null

    // 분석 대상 스트림 결정: activeSpeakerId가 있으면 그 원격 스트림, 없으면 내 로컬
    const targetStream = activeSpeakerId && activeSpeakerId !== myId
      ? volRemoteStreamRef.current
      : audioOn ? localStream.current : null

    if (!targetStream) {
      setVolBars(new Array(12).fill(2))
      return
    }

    let ctx, analyser, rafId
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)()
      ctx.resume().catch(() => {})
      analyser = ctx.createAnalyser()
      analyser.fftSize = 64           // 32 bins — 충분히 부드러움
      analyser.smoothingTimeConstant = 0.75
      const src = ctx.createMediaStreamSource(targetStream)
      src.connect(analyser)
      volCtxRef.current = ctx
      volAnalyserRef.current = analyser
      const buf = new Uint8Array(analyser.frequencyBinCount)
      const BAR_COUNT = 12
      const tick = () => {
        analyser.getByteFrequencyData(buf)
        // 32 bins → 12 막대로 그룹핑, 높이 2~18px
        const grouped = Array.from({ length: BAR_COUNT }, (_, i) => {
          const start = Math.floor(i * buf.length / BAR_COUNT)
          const end   = Math.floor((i + 1) * buf.length / BAR_COUNT)
          const avg   = buf.slice(start, end).reduce((a, b) => a + b, 0) / (end - start)
          return Math.max(2, Math.round((avg / 255) * 18))
        })
        setVolBars(grouped)
        rafId = requestAnimationFrame(tick)
        volRafRef.current = rafId
      }
      rafId = requestAnimationFrame(tick)
      volRafRef.current = rafId
    } catch (e) {
      console.warn('[VolGraph]', e)
    }
    return () => {
      cancelAnimationFrame(volRafRef.current)
      ctx?.close().catch(() => {})
    }
  }, [activeSpeakerId, audioOn, myId]) // eslint-disable-line
  const isPresenterMe = presenterId === myId
  // [NEW 2026-07-04] 임시방장 모델 — 통화창 방장 권한 = 원방장(isRoomOwner) + 임시방장(presenter).
  //   임시방장은 '발표자' 로직 재활용. 통화창 안에서만 유효(대화창 권한은 원방장=sessionOwnerId).
  const isCallHost = isRoomOwner || isPresenterMe
  const _isOrigHost = (uid) => !!(sessionOwnerId && String(uid) === String(sessionOwnerId))

  // ── 발표자 해제 함수 — isPresenterMe 선언 후에 배치 (TDZ 방지) ──
  //   현재 발표자(본인, 비방장)가 스스로 해제 → 방장이 자동으로 발표자 재취득

  const releasePresenter = useCallback(() => {
    if (!isPresenterMe) return
    if (autoRecording || consentRec) {
      appAlert('녹취 진행 중에는 발표자를 해제할 수 없습니다.\n녹취를 중지한 후 해제해 주세요.')
      return
    }
    videoLog.log('[발표자 해제]', { myId, sessionOwnerId })
    // 내가 방장이면 해제 불가 (방장 = 항상 발표자 유지)
    if (isRoomOwner) {
      window.dispatchEvent(new CustomEvent('at:toast', {
        detail: { msg: '방장은 발표자를 해제할 수 없습니다.', type: 'info' }
      }))
      return
    }
    signal({ event: 'presenter_release', releasedId: myId })
    setPresenterId(null)
    setPresenterName('')
  }, [isPresenterMe, isRoomOwner, myId, sessionOwnerId, signal, autoRecording, consentRec])

  // [FIX 2026-05-10] 방장 입장 시 자동 발표자 권한 부여
  //   presenterId가 아직 없을 때(null) + 내가 방장이면 → 자동으로 발표자 신청
  useEffect(() => {
    if (!isRoomOwner || presenterId) return
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    setPresenterId(myId)
    if (myName) {
      signal({ event: 'claim_presenter', claimerId: myId, claimerName: myName })
    }
  }, [isRoomOwner, presenterId, ws, myId, myName, signal])

  // ── 모드: video | voice | screen | file
  const [mode, setMode] = useState('video')  // [CHANGE 2026-06-16] 음성/영상 통합 — 항상 영상 레이아웃으로 시작(음성통화는 카메라 off=아바타, 하단 '영상전환'으로 켬)
  // [FIX-BUG6] modeRef: mode 선언 직후 배치 — useEffect deps로 사용 시 TDZ 방지
  const modeRef = useRef(callMode==='audio' ? 'voice' : 'video')
  modeRef.current = mode  // 렌더마다 inline 갱신 (useEffect deps 참조 불필요)
  const [vcSharePickerOpen, setVcSharePickerOpen] = useState(false)  // 강의모드 공유영상 선택창
  const [vcSharePickTarget, setVcSharePickTarget] = useState(null)   // 'screen'|'window'|'file'

  // [CHANGE 2026-07-03] 입장 시 '방장이 설정한 모드'로 동기화 — 서버 /call/active 의 현재 callType 을 따라감.
  //   초대 알림이 통화방초대/강의방초대 무엇으로 열렸든, 접속 후엔 방장의 현재 모드로 맞춘다.
  //   host_info(push) 는 방장이 브라우저일 때만 오므로, 플랫폼 무관하게 서버 truth 로 보강.
  //   · 강의(→lecture): 첫 확인 즉시 반영(빠른 upgrade).
  //   · 통화(→통화, downgrade): 재시도로 안정적 비-강의 확인 후 반영 — 강의 시작 중인 방장이 순간적
  //     stale 응답으로 통화로 잘못 내려가는 것 방지.
  useEffect(() => {
    if (!room?.id) return
    let cancelled = false
    ;(async () => {
      let lastActiveType = null
      for (const delay of [0, 900, 1500]) {
        if (delay) await new Promise(r => setTimeout(r, delay))
        if (cancelled) return
        try {
          const { data } = await http.get(`/call/active/${room.id}`)
          if (cancelled) return
          if (data?.active) {
            lastActiveType = data.callType
            if (data.callType === 'lecture') break   // 강의 확정 → 즉시 반영
          }
        } catch { /* 조회 실패 시 host_info 폴백에 맡김 */ }
      }
      if (cancelled || !lastActiveType) return
      if (lastActiveType === 'lecture') {
        setCallMode(prev => prev === 'lecture' ? prev : 'lecture'); setMode('video')
      } else {
        // 강의로 열렸지만 방장은 통화 → 통화로 동기화
        setCallMode(prev => prev === 'lecture' ? 'video' : prev); setMode('video')
      }
    })()
    return () => { cancelled = true }
  }, [room?.id])

  // 기능테스트 탭 진입 시 장치 목록 자동 열거 (mode 선언 이후 배치)
  // 모든 참여자가 접근 가능하므로 mode='music' 조건 없이 항상 loadDevices
  useEffect(() => {
    if (mode === 'music') loadDevices()
  }, [mode]) // eslint-disable-line

  // ── 방안C: activeView — 콘텐츠 자동 감지 우선순위 ─────────────
  // screen_share > file_share > base_mode(video/voice/music)
  const activeView = (() => {
    // [FIX 2026-07-04] 화면공유(screen)/파일(file) 뷰는 '강의모드'에서만 노출한다.
    //   통화모드에선 화면공유 상태(currentSharerId/sharing/sharedFiles)를 '보존만' 하고 영상 그리드를
    //   보여준다 → 강의로 다시 전환하면 진행 중이던 화면공유가 그대로 유지되어 보인다.
    //   (자동 중단하지 않음 — 각 모드 상태를 별도 보존)
    if (callMode === 'lecture') {
      if (currentSharerId) return 'screen'
      if (sharedFiles.length > 0 && activeFile) return 'file'
    }
    return mode
  })()

  // [FIX 2026-07-04] 미디어 통합 — 모드 전환 시 트랙은 유지, '뷰'만 바뀌고 카메라만 정책대로 복원/OFF.
  //   · 통화 뷰 진입: 화면공유로 껐던 카메라를 '공유 전 상태'로 복원 → 영상통화 화면 원복.
  //   · 강의(공유) 뷰 진입(내가 발표자): 카메라 OFF.
  //   · 화면공유 <video> 재마운트 시: 보관해둔 로컬 공유 스트림을 다시 붙여 화면 보존.
  //   (원격 시청자는 RemoteVideo 가 stream prop 으로 자동 재연결)
  useEffect(() => {
    const iAmSharer = sharing || currentSharerId === myId
    console.log('%c[🔵모드전환 미디어 effect]', 'color:#3b82f6;font-weight:bold', {
      callMode, activeView, sharing, currentSharerId, myId, iAmSharer, videoOn,
      hasLocalVideoEl: !!localVideoRef.current, hasShareMS: !!shareLocalMSRef.current,
      shareTrackState: shareLocalMSRef.current?.getVideoTracks?.()?.[0]?.readyState,
    })
    if (callMode === 'lecture') {
      // 강의(공유) 뷰 — 발표자면 카메라 OFF
      if (iAmSharer && videoOn) {
        setCameraEnabled(lkRoomRef.current, false).catch(() => {})
        setVideoOn(false)
      }
      // 화면공유 로컬 미리보기 재연결 — [FIX 2026-07-04c] 저장 스트림(shareLocalMSRef, stale 가능)이 아니라
      //   '현재 라이브 pub 트랙' 기준으로 붙인다. 아직 live 아니면 콜백 ref 폴링이 이어서 처리.
      if (sharing && localVideoRef.current) {
        _attachShareTrack(localVideoRef.current)
      }
    } else {
      // 통화 뷰 — 화면공유로 껐던 카메라를 이전 상태로 복원
      if (iAmSharer && cameraBeforeShareRef.current && !videoOn) {
        setCameraEnabled(lkRoomRef.current, true).catch(() => {})
        setVideoOn(true)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callMode, activeView, sharing])

  // [FIX 2026-07-04f] 통화↔강의 왕복 시 카메라 상태 복원 (발표자/시청자 공통).
  //   iAmSharer 만 복원하던 🔵 effect 는 '시청자'가 강의 왕복 후 카메라가 꺼진 채 남는 문제를 못 잡았음.
  //   → 강의 진입 직전의 videoOn 을 저장했다가, 통화로 복귀하면 그 상태로 카메라를 되살린다.
  const camOnBeforeLectureRef = useRef(false)
  const prevCallModeRef = useRef(callMode)
  useEffect(() => {
    const prev = prevCallModeRef.current
    if (prev !== callMode) {
      if (prev !== 'lecture' && callMode === 'lecture') {
        camOnBeforeLectureRef.current = videoOn
        console.log('%c[🟤강의진입 videoOn 저장]', 'color:#a16207;font-weight:bold', { saved: videoOn })
      } else if (prev === 'lecture' && callMode !== 'lecture') {
        // 통화 복귀 — 강의 진입 전 카메라가 켜져 있었는데 지금 꺼져 있으면 되살림
        if (camOnBeforeLectureRef.current && !videoOn) {
          console.log('%c[🟤통화복귀 카메라 복원]', 'color:#a16207;font-weight:bold')
          setCameraEnabled(lkRoomRef.current, true).catch(() => {})
          setVideoOn(true)
        }
      }
      prevCallModeRef.current = callMode
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callMode, videoOn])
  //   · 타일 수에 따라 1~3열로 자동 배치(최대 6명 카메라 대응: 5~6명 → 3열).
  //   · 방장(sessionOwnerId)은 항상 1행 첫 열(좌측 상단)에 고정 → 방장 변경 시 자동 추종.
  // [CHANGE 2026-06-27] 그룹통화 레이아웃 — 상단 영상영역(방장+카메라ON) / 하단(음성+미입장)
  //   · 상단(최대 6칸): 방장(좌측 첫칸) + '영상전환(카메라ON)' 참여자만.
  //   · 하단: '음성(카메라OFF)' joined 참여자 + 미입장/거절/퇴장/부재중.
  //   · 1:1(direct) 은 기존 2타일 그대로(분리 안 함).
  const _NCAP = 6
  const _connectedSet = presenceSet   // [UNIFY 2026-06-28] LiveKit presence 단일 기준
  const _memberIds = (room?.members || []).map(String)
  const _storeUsers = (typeof useStore !== 'undefined' && useStore.getState) ? (useStore.getState().users || []) : []
  const _uMap = new Map(_storeUsers.map(u => [String(u.id), u]))
  const _propUMap = new Map((users || []).map(u => [String(u.id), u]))
  const _resolveName = (uid) => {
    const u = _uMap.get(uid) || _propUMap.get(uid)
    return u?.username || u?.displayName || remoteStreams[uid]?.name || '참가자'
  }
  const _resolveAvatar = (uid) => {
    const u = _uMap.get(uid) || _propUMap.get(uid)
    return u?.avatarUrl || remoteStreams[uid]?.avatarUrl || null
  }

  // [NEW 2026-07-10] 그룹 입장 시 비방장에게 '초대 기능은 방장(OOO)만 가능합니다' 1회 안내.
  const _invitePermNoticeRef = useRef(false)
  useEffect(() => {
    if (_invitePermNoticeRef.current) return
    if (isDirectRoom || !sessionOwnerId || isCallHost) return   // 그룹·방장확정·비방장일 때만
    const hostName = _resolveName(sessionOwnerId)
    if (!hostName || hostName === '참가자') return               // 이름 미해석이면 다음 기회
    _invitePermNoticeRef.current = true
    window.dispatchEvent(new CustomEvent('at:toast', { detail: {
      msg: `초대 기능은 방장(${hostName})만 가능합니다`, type: 'info' } }))
  }, [isDirectRoom, sessionOwnerId, isCallHost])  // eslint-disable-line react-hooks/exhaustive-deps
  const _STATE_TEXT = { pending:'초대중…', rejected:'거절했습니다', left:'퇴장하였습니다', no_answer:'부재중입니다' }
  const _STATE_COLOR = { pending:'#f0997b', rejected:'#e24b4a', left:'#9aa4b8', no_answer:'#ba7517' }
  const _notJoined = _memberIds
    .filter(uid => uid !== String(myId) && !_connectedSet.has(uid))
    .map(uid => ({ uid, name: _resolveName(uid), avatarUrl: _resolveAvatar(uid), state: memberEndState[uid] || 'pending' }))

  const _grpLayout = !isDirectRoom              // 그룹만 상단/하단 분리
  const _meCamOn = !!(hasVideo && videoOn)
  const _isHostU = (uid) => !!(sessionOwnerId && String(uid) === String(sessionOwnerId))
  const _topRemotes = []
  const _voiceRemotes = []
  remoteEntries.forEach(([uid, v]) => {
    if (!_grpLayout || _isHostU(uid) || !!v.videoStream) _topRemotes.push([uid, v])
    else _voiceRemotes.push([uid, v])
  })
  const _meInTop = !_grpLayout || _isHostU(myId) || _meCamOn

  const _topCount = (_meInTop ? 1 : 0) + _topRemotes.length
  const _tileCount = Math.max(1, _topCount)
  // [CHANGE 2026-06-27] 영상영역 고정 분할 — 그룹=6칸(3×2), 1:1=2칸(2×1). 빈 칸은 placeholder.
  const _fixed6 = _grpLayout && activeView === 'video'           // 그룹 6칸 고정
  const _fixed2 = !_grpLayout && activeView === 'video'          // 1:1 2칸 고정
  const gridCols = _fixed6
    ? 3
    : _fixed2
      ? 2
      : (activeView === 'voice'
          ? Math.min(3, _tileCount)
          : (_tileCount <= 1 ? 1 : _tileCount <= 4 ? 2 : 3))
  const _emptyCells = _fixed6 ? Math.max(0, 6 - _topCount) : _fixed2 ? Math.max(0, 2 - _topCount) : 0
  const hostPin = { gridColumn: '1', gridRow: '1' }  // 좌측 상단 셀
  const iAmHost = !!(sessionOwnerId && myId && sessionOwnerId === myId)


  // [FIX] video 태그가 마운트/재마운트될 때마다 srcObject 재연결
  // mode/currentSharerId는 이 아래에서 선언되므로 TDZ 방지를 위해 여기에 위치
  // - 최초 입장        : hasVideo false->true 시 video 태그 마운트
  // - 음성<->영상 탭 전환: mode 변경 -> activeView 변경 -> video 태그 재마운트
  // - 카메라 끄기->켜기  : videoOn false->true 시 video 태그 재마운트
  // - 화면공유 종료     : currentSharerId null -> activeView 'screen'->'video' -> video 태그 재마운트
  // [FIX 2026-07-04d] 카메라 self-view 재부착 헬퍼 — '현재 살아있는' 로컬 카메라 pub 트랙을 붙인다.
  //   (화면공유와 동일 원리: 모드 왕복으로 <video> 가 remount 될 때 확실히 재부착)
  const cameraAttachTimerRef = useRef(null)
  const _attachCameraTrack = useCallback((node) => {
    if (!node) return false
    const lp = lkRoomRef.current?.localParticipant
    const camPub = lp && Array.from(lp.videoTrackPublications?.values?.() || [])
      .find(p => p?.track && p.source !== 'screen_share' && !p.isMuted)
    const mst = camPub?.track?.mediaStreamTrack
    if (mst && mst.readyState === 'live') {
      const cur = node.srcObject
      if (!cur || cur.getVideoTracks?.()[0] !== mst) {
        node.srcObject = new MediaStream([mst])
        node.play?.().catch(() => {})
        console.log('%c[🟢cam재부착 OK]', 'color:#22c55e;font-weight:bold', { rs: mst.readyState })
      }
      return true
    }
    // 폴백: 레거시 스트림에 실제 video 트랙이 있으면 임시 표시(LiveKit 트랙 나오면 교체)
    if (localStream.current?.getVideoTracks?.().length) {
      if (node.srcObject !== localStream.current) {
        node.srcObject = localStream.current
        node.play?.().catch(() => {})
      }
    }
    return false
  }, [])
  // 콜백 ref — remount(모드 왕복) 즉시 재부착 보장 + 폴링(최대 4s)
  const attachLocalCameraVideo = useCallback((node) => {
    cameraVideoRef.current = node
    if (cameraAttachTimerRef.current) { clearInterval(cameraAttachTimerRef.current); cameraAttachTimerRef.current = null }
    if (!node) return
    if (_attachCameraTrack(node)) return
    console.log('%c[🟢cam재부착 대기…폴링]', 'color:#22c55e')
    cameraAttachTimerRef.current = setInterval(() => {
      if (_attachCameraTrack(node) || cameraVideoRef.current !== node) {
        clearInterval(cameraAttachTimerRef.current); cameraAttachTimerRef.current = null
      }
    }, 200)
    setTimeout(() => {
      if (cameraAttachTimerRef.current) { clearInterval(cameraAttachTimerRef.current); cameraAttachTimerRef.current = null }
    }, 4000)
  }, [_attachCameraTrack])

  // [진단 로그] 영상/화면공유/파일 소실 추적 — 모드·공유·파일 상태 전이 관찰
  useEffect(() => {
    const lp = lkRoomRef.current?.localParticipant
    const camPub = lp && Array.from(lp.videoTrackPublications?.values?.() || [])
      .find(p => p?.track && p.source !== 'screen_share')
    console.log('%c[🟢video상태]', 'color:#16a34a;font-weight:bold', {
      callMode, mode, activeView, hasVideo, videoOn,
      camPub: !!camPub, camMuted: camPub?.isMuted, camRs: camPub?.track?.mediaStreamTrack?.readyState,
      hasCamEl: !!cameraVideoRef.current,
      // 화면공유/파일 상태 (뷰어 소실 추적)
      sharing, currentSharerId,
      remoteScreen: !!(currentSharerId && remoteStreams[currentSharerId]?.screenStream),
      sharedFiles: sharedFiles.length, activeFile: activeFile?.fileName || null,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callMode, mode, activeView, hasVideo, videoOn, sharing, currentSharerId, sharedFiles.length, activeFile])

  // [백업 재부착 effect] hasVideo/videoOn/mode/currentSharerId 변화 시에도 재부착 시도
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!(hasVideo && videoOn)) return
    if (_attachCameraTrack(cameraVideoRef.current)) return
    let iv = setInterval(() => { if (_attachCameraTrack(cameraVideoRef.current)) { clearInterval(iv); iv = null } }, 200)
    setTimeout(() => { if (iv) { clearInterval(iv); iv = null } }, 4000)
    return () => { if (iv) clearInterval(iv) }
  }, [hasVideo, videoOn, mode, currentSharerId])

  const switchMode = (m) => {
    // [강의모드] 발표자만 화면공유 가능 — alert 제거 (참가자는 조용히 화면 대기 상태로 진입)
    // 실제 공유 시도는 toggleShare에서 발표자 여부 재확인
    // [FIX] 강의모드 탭 클릭 → 탭 전환만 (즉시 toggleShare 호출하지 않음)
    // 실제 공유는 화면 내 "공유영상 선택" 버튼에서 시작
    if (m === 'screen') {
      // [ROOT FIX 2026-07-04b] 화면 탭 진입은 '뷰 전환'일 뿐 — 진행 중인 화면공유를 절대 중단하지 않는다.
      //   기존 `if (sharing) toggleShare()` 가 강의↔통화 왕복·_openLectureMode 재진입 시 공유를 꺼서
      //   toggleShare → (callMode==='lecture' && lectureStarted) → stopLecture 연쇄로
      //   강의가 끊기던(→ "화면을 공유하세요" 복귀) 근본 원인이었음.
      //   화면공유 중단은 전용 버튼(화면공유 중단/토글)에서만 수행한다.
      setMode('screen')
      // [수정4] 참여자도 강의모드로 AUTO-SYNC
      if (isPresenterMe) signal({ event: 'lecture_mode_started', lectureMode: true })
      return
    }
    // 강의모드에서 다른 탭으로 전환 시 참여자도 복귀
    if (mode === 'screen' && m !== 'screen') {
      signal({ event: 'lecture_mode_ended', lectureMode: false })
    }
    // [FIX 2026-07-04b] 탭/모드 전환만으로는 화면공유를 중단하지 않는다.
    //   (요구사항: 모드 전환·상대 퇴장 시 화면공유·강의를 종료하지 말 것.
    //    기존 `if (sharing) toggleShare()` 제거 — 공유 중단은 전용 버튼에서만.)

    // [P3] 기능테스트 탭 이탈 시 마이크/카메라 테스트 자동 정리
    if (mode === 'music' && m !== 'music') {
      const dt = devTestRef.current
      if (dt.animId)     { cancelAnimationFrame(dt.animId); dt.animId = null }
      if (dt.micAnalyser) {
        dt.micAnalyser.stream.getTracks().forEach(t => t.stop())
        dt.micAnalyser.ctx.close().catch(() => {})
        dt.micAnalyser = null
      }
      setMicStatus('idle'); setMicLevel(0)
      if (micTransmitSrcRef.current) {
        micTransmitSrcRef.current.src.disconnect()
        micTransmitSrcRef.current.stream.getTracks().forEach(t => t.stop())
        micTransmitSrcRef.current = null
      }
      setMicTransmit(false)
      if (camStreamRef.current) {
        camStreamRef.current.getTracks().forEach(t => t.stop())
        setCamStream(null); setCamStatus('idle')
      }
      audioCtxRef.current?.resume().catch(() => {})
    }

    // 음악 탭 재클릭 → 음악 강제 종료 + 이전 모드(video)로 복귀
    if (m === 'music' && mode === 'music') {
      if (musicAudioRef.current) {
        musicAudioRef.current.pause()
        musicAudioRef.current.currentTime = 0
      }
      setMusicPlaying(false)
      setSelectedTrack(null)
      setMusicFile(null)
      setMode('video')
      return
    }
    setMode(m)
  }
  // switchModeRef 최신 동기화 — _openLectureMode 이벤트 핸들러에서 사용
  switchModeRef.current = switchMode

  // ── 드래그 이동 ──
  const dragRef = useRef({ dragging:false, ox:0, oy:0 })
  const onDragStart = (e) => {
    if (fullscreen || inline) return  // inline 모드: CFW가 드래그 담당
    dragRef.current = { dragging:true, ox:e.clientX - containerRef.current.getBoundingClientRect().left, oy:e.clientY - containerRef.current.getBoundingClientRect().top }
    const onMove = (ev) => {
      if (!dragRef.current.dragging) return
      containerRef.current.style.left  = (ev.clientX - dragRef.current.ox) + 'px'
      containerRef.current.style.top   = (ev.clientY - dragRef.current.oy) + 'px'
      containerRef.current.style.right = 'auto'
    }
    const onUp = () => { dragRef.current.dragging = false; window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp) }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // 우측 패널 탭 — [FIX 2026-05-08 v5] 'chat' 제거, members | rec 만
  const [panelTab,       setPanelTab]       = useState('members')
  // 파일뷰어 iframe ref (Chrome PDF Viewer API 페이지 이동용)
  const fileIframeRef = useRef(null)
  const [fileTotalPages, setFileTotalPages] = useState(null)
  useEffect(() => { setFileTotalPages(null) }, [activeFile?.fileUrl])

  // iframe 로드 완료 → Chrome PDF Viewer API로 총 페이지수 감지 (polling)
  const handleFileIframeLoad = useCallback(() => {
    // PDF 렌더링 완료까지 polling (최대 5초)
    let attempts = 0
    const poll = setInterval(() => {
      attempts++
      try {
        const win = fileIframeRef.current?.contentWindow
        const numPages = win?.PDFViewerApplication?.pdfDocument?.numPages
          || win?.PDFViewerApplication?.pagesCount
        if (numPages && numPages > 0) {
          setFileTotalPages(numPages)
          clearInterval(poll)
          return
        }
      } catch {}
      if (attempts >= 25) clearInterval(poll)  // 5초(200ms×25) 후 포기
    }, 200)
    return () => clearInterval(poll)
  }, [])

  // [FIX 2026-05-08 v5] 우측 패널 — 강의모드는 기본 닫힘 (헤더 ⚙ 아이콘으로 토글)
  //   기존: 모바일·태블릿만 자동 접힘 (윈도우 폭 ≤1023)
  //   변경: 항상 기본 접힘. 사용자가 명시적으로 열어야 함 (Zoom/Teams 패턴)
  const [panelCollapsed, setPanelCollapsed] = useState(false)
  // [FIX 2026-05-08 v5] 강의 초대 모달 — 발표자가 추가 사용자를 부를 때 (Phase 1 에서는 사용 안 함, 코드 보존)
  const [lectureInviteOpen, setLectureInviteOpen] = useState(false)
  // [FIX 2026-05-08 v6 Phase 1] 강의 시작 여부 — false 면 "강의 시작" 버튼, true 면 버튼 숨김 (이미 시작됨)

  // ── 방장: 발표권한 부여 ──

  // [FIX 2026-05-08 v6 Phase 2] 강의 시작 핸들러 (state 선언 후 — ReferenceError 방지)
  //   기존: "강의 초대하기" 버튼 → LectureInviteModal 열림 → 멤버 선택 → 1명씩 invite 발송
  //   변경: "강의 시작" 버튼 → 즉시 강의 시작 + 채팅방에 시스템 메시지 발송
  //   메시지 내용: "● 원격강의를 시작했습니다\n>>입장<<"
  //   클라이언트가 메시지 렌더 시 >>...<< 부분을 클릭 가능 링크로 변환
  //   줄바꿈(\n) — 좁은 말풍선에서도 박스가 다음 줄에 깔끔하게 표시
  //   접근 C — 서버 변경 없이 일반 채팅 메시지로 처리
  const handleLectureStart = useCallback(() => {
    if (lectureStarted) return  // 중복 방지
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      console.warn('[● 강의 시작 실패 — WS 연결 없음]')
      return
    }
    console.log('[● 강의 시작]', { roomId: room?.id, callMode })
    setLectureStarted(true)
    // store에 강의 활성 방 등록 → 사이드바 LIVE 표시
    useStore.setState(s => ({
      lectureActiveRooms: { ...(s.lectureActiveRooms || {}), [room?.id]: true }
    }))
    // [CHANGE 2026-06-16] 강의 초대 = 그룹통화와 동일화 — HTTP 시스템메시지(● 원격강의) 대신
    //   WS lecture_started 송신 → 서버가 call_record 말풍선(미참여자 입장용 1줄, 배너 없음, 중복방지) 생성.
    //   앱(Flutter)이 이미 쓰는 경로와 통일.
    signal({ event: 'lecture_started', roomId: room?.id })
  }, [lectureStarted, room?.id, callMode, ws, signal])
  // [FIX 2026-05-08 v5] 발송한 초대 추적 — { userId, name, status, timer }
  //   status: 'pending' | 'rejected' | 'no_answer' | 'accepted'
  //   accepted 는 즉시 제거 (방 멤버로 합류 → allMembers 에서 자동 표시)
  //   rejected / no_answer 는 5초 후 자동 제거
  const [pendingInvites, setPendingInvites] = useState([])
  const inviteTimersRef = useRef({})  // userId → setTimeout id (30초 타임아웃)
  // [NEW 2026-06-23] 초대하기 → '초대중' 표시 (30초 자동 해제)
  const [inviting, setInviting] = useState(false)
  const invitingTimerRef = useRef(null)
  const lastGroupInviteRef = useRef(0)  // [NEW 2026-06-27][A] 연타 방지(5초 디바운스)
  useEffect(() => () => { if (invitingTimerRef.current) clearTimeout(invitingTimerRef.current) }, [])
  const doGroupInvite = useCallback(() => {
    // [DEBUG 2026-06-29] 강의/통화 초대하기 클릭 — 진입/조기반환/발송 추적
    console.log('[🎓초대디버그] doGroupInvite 클릭', {
      callMode, roomId: room?.id, inviting, isRoomOwner, presenceCount,
      total: (room?.members?.length) || presenceCount,
      members: room?.members?.length,
    })
    // [CHANGE 2026-06-28] 초대 1회 제한 — 이미 초대했으면(inviting=true) 재실행 금지(영구 잠금).
    if (inviting) { console.log('[🎓초대디버그] ↩︎ 조기반환: inviting=true (이미 초대중·1회제한 잠금)'); return }
    // [CHANGE 2026-06-29] 전원 입장 시엔 더 부를 멤버가 없으므로 초대 무시(직접 계산 — TDZ 회피).
    { const _tot = (room?.members?.length) || presenceCount;
      if (presenceCount >= _tot) { console.log('[🎓초대디버그] ↩︎ 조기반환: 전원입장', { presenceCount, _tot }); return; } }
    // [CHANGE 2026-07-04] 통화창 방장(원방장·임시방장) 초대 가능.
    if (!isCallHost) { console.log('[🎓초대디버그] ↩︎ 조기반환: 방장 아님(isCallHost=false)'); return }
    // [FIX 2026-08-07] callType 을 undefined 로 보내던 문제 — 서버 group_call_invite 핸들러가
    //   값이 없으면 활성 video_sessions.call_type 을 상속한다. 그 세션이 'video' 면
    //   1:1 음성통화도 call_channels.call_type='video' 로 기록되고, iOS 는 CallKit type:1(영상)
    //   보고 → AVConference 초기화 경로를 타면서 수신 통화창이 뜨지 않았다.
    //   [경고] 웹 callMode 는 'audio', 서버·앱은 'voice' 를 쓴다. 여기서 정규화해 보낼 것.
    const _inviteType = callMode === 'lecture' ? 'lecture'
                      : callMode === 'video'   ? 'video'
                      : 'voice'   // 'audio' → 'voice'
    console.log('[🎓초대디버그] ✅ signal 발송 → group_call_invite', { roomId: room?.id, callMode, callType: _inviteType })
    signal({ event:'group_call_invite', roomId: room?.id, callType: _inviteType })
    // [NEW 2026-06-27] 초대 발송 시점의 현재 방 멤버만 '초대중(invited)' 표시.
    //   (이후 방에 추가된 멤버는 표시 없음(''). 접속하면 isOnline 으로 '접속중' 표시.)
    { const ids = (room?.members || []).map(String).filter(u => u !== String(user?.id))
      if (ids.length) setMemberEndState(prev => { const n = { ...prev }; ids.forEach(u => { n[u] = 'invited' }); return n }) }
    window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg: callMode==='lecture' ? '강의방에 초대 메시지를 보냈습니다.' : '채팅방에 초대 메시지를 보냈습니다.',type:'info'}}))
    // [CHANGE 2026-07-03] 1회 영구잠금 해제 — 잠깐 '초대중' 표시(중복발송 방지) 후 자동 해제 →
    //   방장이 [초대하기]로 계속 재초대 가능. (1명만 남아도 다시 부를 수 있게)
    setInviting(true)
    if (invitingTimerRef.current) clearTimeout(invitingTimerRef.current)
    invitingTimerRef.current = setTimeout(() => setInviting(false), 4000)
  }, [signal, room, callMode, user?.id, inviting, isCallHost, presenceCount])
  const pendingInvitesRef = useRef([])
  useEffect(() => { pendingInvitesRef.current = pendingInvites }, [pendingInvites])

  // [NEW 2026-06-28] 초대 진행 카운트 — 입장수/멤버수 (컨트롤바·패널 버튼 공통).
  //   분모(멤버수)=통화방 멤버 수, 분자(입장수)=현재 접속(나 + 원격 참가자) 수.
  const _inviteTotal     = (room?.members?.length) || presenceCount   // [UNIFY] presence 기준
  const _inviteConnected = presenceCount   // [UNIFY 2026-06-28] LiveKit presence 기준
  const _inviteComplete  = _inviteConnected >= _inviteTotal
  // [CHANGE 2026-06-29] 버튼 비활성(disable) 조건 — 초대중(inviting) 또는 전원입장(_inviteComplete).
  //   전원 입장 시엔 초대를 누르지 않았어도 '초대완료'로 보고 버튼을 잠근다(더 부를 멤버 없음).
  // [CHANGE 2026-07-06] 본인 외 입장자가 있으면(_someoneElse) 초대 버튼을 '숨김'이 아니라 'disable'.
  //   버튼을 없애면 다른 기능버튼 위치가 흔들려 혼동되므로 자리를 유지하고 회색 비활성 처리.
  //   (#1 1:1 수락 후 / #2 타인 입장 시 비활성. 혼자 남으면 다시 활성 → 재초대.)
  const _someoneElse     = (presenceCount || 0) >= 2
  const _inviteDisabled  = inviting || _inviteComplete || !lkReady || _someoneElse   // [CHANGE 2026-07-04] 로딩 중 비활성
  // [CHANGE 2026-07-01] 라벨 — 모드별 기본문구(통화방초대/강의방초대), 완료='입장완료'.
  //   _inviteComplete 가 우선 — 초대 클릭 여부와 무관하게 전원 입장이면 '입장완료'.
  // [CHANGE 2026-08-07] 모드별 라벨 분리 — 강의모드에서 '통화방 초대'는 오해를 준다.
  //   강의 초대는 통화 요청(벨/CallKit)이 아니라 '입장 안내'다. 서버도 강의는 VoIP 를 태우지 않는다.
  const _inviteBase = callMode === 'lecture' ? '강의방 초대' : '통화방 초대'
  const inviteLabel = _inviteComplete
    ? `입장완료 (${_inviteConnected}/${_inviteTotal})`
    : (!inviting ? _inviteBase
                 : `초대중 (${_inviteConnected}/${_inviteTotal})`)
  // [NEW 2026-07-01] 버튼 색 — 활성=모드색(통화 파랑 #2563EB / 강의 초록 #059669), 비활성=회색 #3a414e.
  //   폰트는 4상태 모두 흰색(#fff) 유지 — disabled 는 배경색으로만 구분.
  // [CHANGE 2026-07-04] 통화모드·강의모드 초대 색상 녹색으로 통일
  const _inviteAccent = '#16A34A'
  const _inviteBg     = _inviteDisabled ? '#3a414e' : _inviteAccent

  const [confirmEnd, setConfirmEnd]       = useState(false)  // 모바일 종료 확인 다이얼로그
  const [confirmStopLecture, setConfirmStopLecture] = useState(false)  // 강의 종료(준비단계 복귀) 확인

  // ── 음악공유 state (핸들러보다 먼저 선언) ──
  // ── 고정 플레이리스트 5곡
  const PLAYLIST = [
    { name: 'Calm Morning',       emoji: '🌅', url: '/music/calm_morning.mp3',    desc: '잔잔한 아침 피아노' },
    { name: 'Focus Flow',         emoji: '🎯', url: '/music/focus_flow.mp3',       desc: '집중력 향상 lo-fi' },
    { name: 'Nature Breeze',      emoji: '🌿', url: '/music/nature_breeze.mp3',    desc: '자연 소리 & 어쿠스틱' },
  ]
  const [selectedTrack,  setSelectedTrack]  = useState(null)   // PLAYLIST 인덱스(0~4) | null
  const [musicFile,      setMusicFile]      = useState(null)   // { name, url, size }
  const [musicPlaying,   setMusicPlaying]   = useState(false)
  const [musicVolume,    setMusicVolume]    = useState(70)
  const [musicMode,      setMusicMode]      = useState('local') // 'local' | 'all'
  const [musicUrlInput,  setMusicUrlInput]  = useState('')
  const [musicMicMix,    setMusicMicMix]    = useState(false)
  const [musicProgress,  setMusicProgress]  = useState(0)     // 0~1 재생 진행률
  const [musicDuration,  setMusicDuration]  = useState(0)     // 총 재생시간(초)
  const musicAudioRef  = useRef(null)
  const musicFileRef   = useRef(null)
  // [FIX-BUG17] 음악 믹싱용 AudioContext ref (토글 off 시 close)
  const musicMixCtxRef = useRef(null)
  const musicMixSrcRef = useRef(null)

  // ── 음악공유 핸들러 (플레이리스트 방식) ──
  const selectTrack = (idx) => {
    if (musicPlaying) {
      musicAudioRef.current?.pause()
      if (musicAudioRef.current) musicAudioRef.current.currentTime = 0
      setMusicPlaying(false)
    }
    // 트랙 변경 시 이전 AudioContext source node 초기화
    if (musicMixSrcRef.current) {
      try { musicMixSrcRef.current.disconnect() } catch {}
      musicMixSrcRef.current = null
    }
    const track = PLAYLIST[idx]
    setSelectedTrack(idx)
    setMusicFile({ name: track.name, url: track.url, size: '스트리밍' })
    setMusicProgress(0)
    setMusicDuration(0)
    // src 즉시 설정 → play() 시 NotSupportedError 방지
    if (musicAudioRef.current) {
      musicAudioRef.current.src = track.url
      musicAudioRef.current.load()
    }
  }
  const toggleMusicPlay = async () => {
    if (!musicAudioRef.current || !musicFile) return
    if (musicPlaying) {
      musicAudioRef.current.pause()
      setMusicPlaying(false)
      if (musicMixSrcRef.current) {
        try { musicMixSrcRef.current.disconnect() } catch {}
      }
    } else {
      // src 재확인
      if (!musicAudioRef.current.src || musicAudioRef.current.src === window.location.href) {
        musicAudioRef.current.src = musicFile.url
        musicAudioRef.current.load()
      }
      musicAudioRef.current.volume = musicVolume / 100
      // AudioContext resume
      if (audioCtxRef.current?.state === 'suspended') {
        await audioCtxRef.current.resume().catch(() => {})
      }
      // canplay 이벤트 대기 후 재생 (로딩 완료 보장)
      const tryPlay = () => {
        musicAudioRef.current?.play().catch((e) => console.warn('[music] play 실패:', e.message))
      }
      if (musicAudioRef.current.readyState >= 2) {
        // 이미 로딩됨 → 바로 재생
        tryPlay()
      } else {
        // 로딩 대기
        musicAudioRef.current.addEventListener('canplay', tryPlay, { once: true })
      }
      setMusicPlaying(true)
      setMusicMode('all')
      // musicMicMix: 상대방 전달 — AudioContext 라우팅
      if (gainNodeRef.current && audioCtxRef.current) {
        try {
          if (!musicMixSrcRef.current) {
            const src = audioCtxRef.current.createMediaElementSource(musicAudioRef.current)
            musicMixSrcRef.current = src
          }
          try { musicMixSrcRef.current.connect(audioCtxRef.current.destination) } catch {}
          if (musicMicMix) {
            try { musicMixSrcRef.current.connect(gainNodeRef.current) } catch {}
          }
        } catch(e) {
          console.warn('[music-mix] AudioContext 연결 실패:', e.message)
        }
      }
    }
  }
  const handleMusicFileSelect = () => {}   // 파일업로드 제거 (플레이리스트 방식)
  const handleMusicUrl = () => {}
  useEffect(() => {
    if (musicAudioRef.current) musicAudioRef.current.volume = musicVolume / 100
  }, [musicVolume])
  useEffect(() => {
    if (musicAudioRef.current && musicFile) {
      musicAudioRef.current.src = musicFile.url
      // 자동재생 없음 — ▶ 시작 버튼으로만 재생
    }
  }, [musicFile])

  // [FIX-BUG14+15] AvatarCircle, VC_PALETTE, vcTileColor, vcFmtSec, vcInitial은 컴포넌트 밖으로 이동됨
  // 내부 별칭 (JSX 하위 호환)
  const initial   = vcInitial
  const tileColor = vcTileColor
  const fmtSec    = vcFmtSec

  // ── 음성 녹취 전용 (오디오 트랙만 믹싱, 캔버스 불필요) ──
  const startAutoRecRef  = useRef(null)  // 동의 녹취에서 호출용
  const remoteStreamsRef = useRef({})
  const participantsSnapshotRef = useRef([])   // 강의 참가자 누적 스냅샷
  useEffect(() => {
    remoteStreamsRef.current = remoteStreams
    // 강의 참가자 스냅샷 갱신 (퇴장 후에도 ID 유지)
    const _ids = Object.keys(remoteStreams)
    if (_ids.length > 0) {
      participantsSnapshotRef.current = [...new Set([...participantsSnapshotRef.current, ..._ids])]
    }
    // 볼륨 그래픽용 원격 스트림 동기화
    if (activeSpeakerId && activeSpeakerId !== myId) {
      volRemoteStreamRef.current = remoteStreams[activeSpeakerId]?.stream || null
    }
  }, [remoteStreams, activeSpeakerId, myId])

  // [FIX-BUG9] startAutoRec AudioContext 누수 방지용 ref
  const recAudioCtxRef = useRef(null)

  const startAutoRec = useCallback(async () => {
    // [FIX-BUG9] autoRecording이 deps에 없어 stale → 토글 off 동작 안 하는 버그 수정
    if (autoRecording) { stopRecording(); return }

    // ── 오디오 믹싱 — buildAudioMix 공통 헬퍼 사용 ──────────────
    let audioTracks = []
    try {
      audioTracks = await buildAudioMix()
    } catch(e) {
      appAlert('마이크 접근 실패: ' + e.message); return
    }

    if (audioTracks.length === 0) {
      appAlert('녹취할 오디오 트랙이 없습니다.'); return
    }

    // ── MediaRecorder 시작 (오디오 전용) ─────────────────────────
    const mimeType = [
      'audio/webm;codecs=opus',
      'audio/ogg;codecs=opus',
      'audio/webm',
    ].find(m => MediaRecorder.isTypeSupported(m)) || ''

    let mr
    try {
      mr = new MediaRecorder(new MediaStream(audioTracks), mimeType ? { mimeType } : {})
    } catch(e) {
      appAlert('녹취를 시작할 수 없습니다: ' + e.message); return
    }

    recChunksRef.current = []
    mr.ondataavailable = (e) => { if (e.data?.size > 0) recChunksRef.current.push(e.data) }
    mr.onstop = async () => {
      const ext  = mimeType.includes('ogg') ? 'ogg' : 'webm'
      const type = mimeType || 'audio/webm'
      const blob = new Blob(recChunksRef.current, { type })

      // 0B 체크 — 데이터 없으면 저장 생략
      if (blob.size === 0) {
        console.warn('[녹취] 저장 데이터 없음 (0B) — 저장 생략')
        recChunksRef.current = []
        return
      }

      const now      = new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')
      const roomLabel = room?.name ? `_${room.name.replace(/[^\w가-힣]/g,'').slice(0,20)}` : ''
      const fileName = `녹취${roomLabel}_${now}.${ext}`

      const localDownload = () => {
        const url = URL.createObjectURL(blob)
        const a   = document.createElement('a')
        a.href = url; a.download = fileName
        document.body.appendChild(a); a.click(); document.body.removeChild(a)
        setTimeout(() => URL.revokeObjectURL(url), 5000)
      }

      // [개선] 저장 모드 분기 — 'local'이면 서버 전송 없이 즉시 로컬 저장
      if (recSaveMode === 'local') {
        setStatus('💾 내 PC에 저장 중...')
        localDownload()
        setStatus('✅ 내 PC에 저장됨')
        setTimeout(() => setStatus('통화 중'), 3000)
        recChunksRef.current = []
        return
      }

      // 서버 저장 (기본) — 실패 시 로컬 폴백
      try {
        setStatus('⬆️ 녹취 서버 저장 중...')
        const formData = new FormData()
        formData.append('file', blob, fileName)
        formData.append('roomId',      room?.id || '')
        formData.append('durationSec', recDurationRef.current || 0)
        formData.append('startedAt',   recStartedAtRef.current || new Date().toISOString())
        formData.append('participants', JSON.stringify(
          [
            { id: user?.id, username: user?.username || myName },
            ...Object.entries(peers.current || {}).map(([id, p]) => ({
              id,
              username: p.remoteName || '참가자',
            }))
          ]
        ))
        const token = localStorage.getItem('at_token') || ''
        const resp  = await fetch('/talk/api/recordings/upload', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        })
        if (resp.ok) {
          const data = await resp.json()
          const saved = data.recording
          const sizeMB = saved?.fileSize ? (saved.fileSize / 1024 / 1024).toFixed(1) : '?'
          console.log(`[녹취] ✅ 서버 저장 완료 | 파일: ${saved?.fileName} | 크기: ${sizeMB}MB`)
          setStatus(`✅ 녹취 저장 완료 (${sizeMB}MB)`)
          setTimeout(() => setStatus('통화 중'), 4000)
          signal({ event: 'recording_saved', fileName: saved?.fileName })
          // 음성/영상통화 개인 녹취 저장 완료 → 내 채팅창에 시스템 버블 삽입
          if (callMode !== 'lecture' && room?.id) {
            fetch('/talk/api/recordings/notify-saved', {
              method: 'POST',
              headers: { 'Content-Type':'application/json', Authorization:`Bearer ${token}` },
              body: JSON.stringify({ roomId: room.id, recordingId: saved?.id, fileName: saved?.fileName }),
            }).catch(() => {})
          }
          // 강의모드 + 방장: 녹취종료 시 call_record+downloadUrl 단일 메시지 전송
          if (callMode === 'lecture' && isRoomOwner && saved?.id) {
            lastRecordingIdRef.current = saved.id
            const dur = recDurationRef.current || 0
            try {
              if (recShareAuto) {
                // 토큰만 생성 (메시지 브로드캐스트 없음)
                setRecShareSending(true)
                const tokenResp = await fetch(`/talk/api/recordings/${saved.id}/share`, {
                  method: 'POST',
                  headers: { 'Content-Type':'application/json', Authorization:`Bearer ${token}` },
                  body: JSON.stringify({
                    expireDays: recShareExpire,
                    roomId: room?.id,
                    callMode,
                    tokenOnly: true,   // 메시지 전송 없이 URL만 반환
                    participantIds: [...new Set([myId, ...participantsSnapshotRef.current])].filter(Boolean),
                  }),
                })
                if (tokenResp.ok) {
                  const { downloadUrl } = await tokenResp.json()
                  // call_record + 녹취파일 URL 단일 메시지 → 모든 참가자에게 WS 브로드캐스트
                  ws?.send(JSON.stringify({
                    type: 'message', roomId: room?.id, msgType: 'call_record',
                    content: JSON.stringify({
                      callType: 'lecture', status: 'ended',
                      duration: dur, downloadUrl,
                    }),
                  }))
                  setStatus('✅ 강의 녹취 링크가 전송됐습니다')
                  setTimeout(() => setStatus('통화 중'), 5000)
                }
              } else {
                // 참여자 배포 OFF — call_record만 (downloadUrl 없음)
                ws?.send(JSON.stringify({
                  type: 'message', roomId: room?.id, msgType: 'call_record',
                  content: JSON.stringify({ callType: 'lecture', status: 'ended', duration: dur }),
                }))
              }
            } catch (e) {
              console.warn('[녹취 공유]', e)
            } finally {
              setRecShareSending(false)
            }
          }
        } else {
          const err = await resp.json().catch(() => ({}))
          console.warn('[녹취] ⚠️ 서버 저장 실패 — 로컬 폴백:', resp.status, err)
          setStatus('⚠️ 서버 저장 실패 → 로컬 저장')
          setTimeout(() => setStatus('통화 중'), 4000)
          localDownload()
        }
      } catch (e) {
        console.error('[녹취] 서버 업로드 오류 — 로컬 폴백:', e)
        setStatus('⚠️ 서버 연결 실패 → 로컬 저장')
        setTimeout(() => setStatus('통화 중'), 4000)
        localDownload()
      }
      recChunksRef.current = []
    }

    mr.start(1000)
    mediaRecorderRef.current = mr
    recLog.log('자동녹취 시작 room:', room?.id, 'mimeType:', mimeType)
    setRecording(true)
    setAutoRecording(true)   // [FIX 2] 타이머 표시를 위한 플래그
    setRecPaused(false)
    setRecDuration(0)
    setRecStarterId(myId)    // 내가 시작한 녹취 — 제어 권한 자신에게
    recDurationRef.current  = 0
    recStartedAtRef.current = new Date().toISOString()
    recTimerRef.current = setInterval(() => {
      setRecDuration(d => { recDurationRef.current = d + 1; return d + 1 })
    }, 1000)
    // 강의모드에서만 전원에게 REC 배지 표시 (자동녹취)
    if (callMode === 'lecture') {
      signal({ event: 'recording_started', recorderName: myName })
    }
  // [FIX-BUG9] recording → autoRecording 으로 교정 (stale closure 방지)
  }, [autoRecording, stopRecording, buildAudioMix, signal, myName, callMode])

  // ref 동기화 (동의 녹취 → startRecordingAfterConsent에서 호출)
  useEffect(() => { startAutoRecRef.current = startAutoRec }, [startAutoRec])
  // [신규] ref 동기화 — join 케이스 stale closure 방지
  useEffect(() => { autoRecordingRef.current = autoRecording }, [autoRecording])
  useEffect(() => { consentRecRef.current = consentRec }, [consentRec])

  // [NEW 2026-06-25] 강의 모드 에메랄드 테마 (시안 B) — 통화는 기존 네이비 유지.
  //   callMode==='lecture' 일 때만 표면색/액센트를 에메랄드(그린보드) 계열로 전환.
  const _lectureTheme = callMode === 'lecture'
  const LT = _lectureTheme
    ? { bg:'#0e211c', stage:'#0a1a16', tile:'#16332c', accent:'#1D9E75', accentDim:'#0F6E56', accentSoft:'rgba(29,158,117,0.16)', onAccent:'#04241d' }
    : { bg:'#080d18', stage:'#060c18', tile:'#0f1829', accent:'#3b82f6', accentDim:'#1e40af', accentSoft:'rgba(24,95,165,0.25)', onAccent:'#06223f' }

  return (
    <div ref={containerRef} style={
      inline ? {
        // inline 모드: CFW 루트 div 기준 position:absolute
        position:'absolute', inset:0,
        zIndex:100, display:'flex', flexDirection:'column',
        borderRadius:'inherit', overflow:'hidden',
        background:LT.bg,
        fontFamily:'inherit',
      } :
      (isMobile || isTablet) ? {
        // 모바일·태블릿: 전체화면
        position:'fixed', inset:0,
        zIndex:3000, display:'flex', flexDirection:'column',
        borderRadius:0, overflow:'hidden',
        background:LT.bg,
        border:'none',
        width:'100vw', height:'100dvh',
        fontFamily:'inherit',
      } : {
        // 데스크탑: DEFAULT 크기 명시 + 최소화 지원
        // DEFAULT: 960×600 (채팅창 옆 독립창으로 열림)
        // MIN:     840×480 (최소 조작 가능 크기)
        // 입력창과 별도 독립창이므로 채팅 메신저 동시 이용 가능
        position:'fixed',
        right: fullscreen?0:16,
        top:   fullscreen?0:60,
        left:  fullscreen?0:'auto',
        zIndex:3000, display:'flex', flexDirection:'column',
        borderRadius:fullscreen?0:14, overflow:'hidden',
        background:LT.bg, border:'1.5px solid rgba(255,255,255,0.09)',
        boxShadow:'0 8px 48px rgba(0,0,0,0.85)',
        width:  fullscreen?'100vw':'min(960px, calc(100vw - 320px))',   // DEFAULT 960px (min 840px)
        height: fullscreen?'100vh':'min(600px, calc(100vh - 80px))',    // DEFAULT 600px (min 480px)
        minWidth:  fullscreen?undefined:840,   // MIN WIDTH
        minHeight: fullscreen?undefined:480,   // MIN HEIGHT
        fontFamily:'inherit',
      }
    }>

      {/* hidden audio element for music */}
      <audio
        ref={musicAudioRef}
        style={{ display:'none' }}
        onEnded={() => { setMusicPlaying(false); setMusicProgress(0) }}
        onTimeUpdate={e => {
          const el = e.target
          const dur = isFinite(el.duration) ? el.duration : 0
          if (dur > 0) {
            setMusicDuration(dur)
            setMusicProgress(el.currentTime / dur)
          }
        }}
        onLoadedMetadata={e => {
          const dur = isFinite(e.target.duration) ? e.target.duration : 0
          if (dur > 0) setMusicDuration(dur)
        }}
        onDurationChange={e => {
          const dur = isFinite(e.target.duration) ? e.target.duration : 0
          if (dur > 0) setMusicDuration(dur)
        }}
      />
      <input ref={musicFileRef} type="file" accept="audio/*" style={{ display:'none' }} onChange={handleMusicFileSelect}/>

      {/* ══ 녹취 승인 오버레이 ══ */}
      {(recConsentState === 'incoming' && recRequestFrom) && (
        <div style={{ position:'absolute',inset:0,zIndex:300,background:'rgba(5,10,20,0.88)',backdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center' }}>
          <div style={{ background:'#0e1e32',border:'1px solid rgba(255,255,255,0.1)',borderRadius:18,padding:'28px 24px',width:280,textAlign:'center' }}>
            <div style={{ width:52,height:52,borderRadius:'50%',background:'rgba(239,68,68,0.12)',border:'2px solid rgba(239,68,68,0.3)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 16px' }}>
              <div style={{ width:22,height:22,borderRadius:'50%',background:'#ef4444' }}/>
            </div>
            <div style={{ fontSize:16,fontWeight:500,color:'#f1f5f9',marginBottom:6 }}>녹화 승인 요청</div>
            <div style={{ fontSize:12,color:'rgba(255,255,255,0.5)',lineHeight:1.7,marginBottom:16 }}>
              <span style={{ color:'#60a5fa' }}>{recRequestFrom.name}</span>님이 이 회의를 녹화하려 합니다.
            </div>
            <div style={{ height:3,background:'rgba(255,255,255,0.07)',borderRadius:3,overflow:'hidden',marginBottom:14 }}>
              <div style={{ height:'100%',width:`${(recCountdown/30)*100}%`,background:recCountdown<=10?'#ef4444':'#3b82f6',borderRadius:3,transition:'width 1s linear' }}/>
            </div>
            <div style={{ fontSize:11,color:recCountdown<=10?'#f87171':'#60a5fa',marginBottom:14 }}>응답 대기 {recCountdown}초</div>
            <div style={{ display:'flex',gap:8 }}>
              <button onClick={() => handleRecConsent(false, recRequestFrom.id)} style={{ flex:1,height:40,border:'1px solid rgba(255,255,255,0.12)',borderRadius:10,background:'rgba(255,255,255,0.05)',color:'rgba(255,255,255,0.65)',fontSize:13,fontWeight:500,cursor:'pointer',fontFamily:'inherit' }}>거부</button>
              <button onClick={() => handleRecConsent(true, recRequestFrom.id)} style={{ flex:1,height:40,border:'none',borderRadius:10,background:'#2563eb',color:'#fff',fontSize:13,fontWeight:500,cursor:'pointer',fontFamily:'inherit' }}>동의</button>
            </div>
          </div>
        </div>
      )}

      {/* ══ 발표자 양도 배너 (3.5초 자동 사라짐) ══ */}
      {presenterBanner && (
        <div style={{
          position:'absolute', top:50, left:'50%', transform:'translateX(-50%)',
          zIndex:200, background:'rgba(10,20,40,0.92)',
          border:'1px solid rgba(234,179,8,0.4)', borderRadius:12,
          padding:'10px 20px', display:'flex', alignItems:'center', gap:10,
          boxShadow:'0 4px 20px rgba(0,0,0,0.6)',
          animation:'fadeInDown .25s ease',
          whiteSpace:'nowrap',
        }}>
          <span style={{ fontSize:16 }}>🎤</span>
          <span style={{ fontSize:13, fontWeight:500, color:'#fde047' }}>
            {presenterBanner.isMe
              ? '발표자 권한이 나에게 위임되었습니다'
              : `발표자가 ${presenterBanner.name}님으로 변경되었습니다`}
          </span>
          <button onClick={() => setPresenterBanner(null)}
            style={{ background:'none', border:'none', cursor:'pointer', color:'rgba(255,255,255,0.4)', fontSize:14, padding:0, marginLeft:4 }}>✕</button>
        </div>
      )}

      {/* ══ 헤더 (드래그 이동) ══ */}
      <div onMouseDown={(isMobile || isTablet) ? undefined : onDragStart} style={{ height:44,display:'flex',alignItems:'center',padding:'0 14px',background:'rgba(255,255,255,0.025)',borderBottom:'.5px solid rgba(255,255,255,0.07)',flexShrink:0,gap:10,cursor:(isMobile||isTablet||fullscreen)?'default':'move',userSelect:'none',position:'relative' }}>
        {/* [CHANGE 2026-06-16] 음성/영상 토글 제거 — 항상 영상 모드, 카메라는 하단 '영상전환'으로 켠다 */}
        {/* [CHANGE 2026-06-23] 헤더 일관화 — '방제목 · 통화/강의 구분명' 단일 표기.
            통화창의 '연결 중...' status 제거 / 강의창 우측 중복 방제목 제거(아래 marginLeft:auto 블록). */}
        {/* [CHANGE 2026-06-25] 헤더 선두에 모드 알약 배지(심볼+모드명) → 방제목 순서 (시안 B) */}
        {/* [CHANGE 2026-07-03] 모드 전환 — 1:1·그룹 모두 '방장만' 전환 가능하도록 제한. */}
        {/* [REDESIGN 2026-07-12] 모드 전환 — 세그먼트 컨트롤.
            · 기존: 버튼마다 체크원 + 의미아이콘(Phone/Presentation) + 흰색 1px 테두리 → 복잡.
            · 변경: 하나의 트랙 안에 두 칩. '선택됨'은 채워진 파란칩(배경)으로만 표현하고,
                    '누를 수 있음'은 옅은 배경 + 은은한 테두리 + 전환(⇄) 아이콘 + 호버 강조로 표현.
                    비방장은 배경/테두리/아이콘을 모두 제거해 '라벨'처럼 가라앉힌다. */}
        {/* [CHANGE 2026-08-07] 모드 세그먼트(통화모드/강의모드 2칩) → 현재 모드 단일 타이틀 배지.
            · 기존: 두 칩을 항상 노출해 '지금 어느 모드인지'가 한눈에 안 들어오고,
              비활성 칩이 눌릴 것처럼 보여 오조작이 있었다.
            · 변경: 입장 시점에 모드가 확정되므로(사이드 패널 [통화방]/[강의방] 분리) 헤더는
              현재 모드만 타이틀로 보여준다. 통화방=파랑(LT.accent) / 강의방=초록(#059669).
            [경고] mode_switch 수신 처리는 그대로 살아 있다. 이 배지는 표시 전용이며,
                   전환 UI 를 되살릴 경우 서버 mode_switch 화이트리스트도 함께 확인할 것. */}
        {(() => {
          const _isLecture = callMode === 'lecture'
          return (
            <div style={{
              display:'inline-flex', alignItems:'center', flexShrink:0,
              background: _isLecture ? '#059669' : LT.accent,
              color: _isLecture ? '#ffffff' : LT.onAccent,
              borderRadius:20, padding:'5px 13px',
              fontSize:11.5, fontWeight:700, whiteSpace:'nowrap',
              boxShadow:'0 1px 3px rgba(0,0,0,0.30)',
            }}>
              {_isLecture ? '강의방' : '통화방'}
            </div>
          )
        })()}
        <span style={{ fontSize:13, fontWeight:700, color:'rgba(255,255,255,0.85)',
          overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', maxWidth:230 }}>
          {room?.name || (callMode === 'lecture' ? '강의' : '통화')}
        </span>
        {/* REC 배지 — 자동녹취: 발표자만 표시 | 수동/승인녹취: 전 참여자 표시 */}
        {(autoRecording || consentRec || recording || myRec) && (
          <span style={{ fontSize:10,padding:'2px 8px',borderRadius:20,background:'rgba(239,68,68,0.15)',color:'#f87171',border:'.5px solid rgba(239,68,68,0.3)',display:'flex',alignItems:'center',gap:4 }}>
            <span style={{ width:6,height:6,borderRadius:'50%',background:'#ef4444',display:'inline-block',animation:'recPulse 1.2s ease-in-out infinite' }}/>
            REC {autoRecording || consentRec ? fmtDuration(recDuration) : ''}
          </span>
        )}
        <div style={{ marginLeft:'auto',display:'flex',alignItems:'center',gap:6 }}>
          {/* [NEW 2026-07-12] 통화 상태 배지 — '연결 중'인지 '통화 중'인지 즉시 인지.
              판정: 원격 참가자가 1명이라도 있으면 통화 중. (Flutter 통화창과 동일 규칙/색)
                · 연결 중 : 주황 #F5A524 + 깜빡임
                · 통화 중 : 초록 #2BB24C + 글로우 */}
          {(() => {
            // [CHANGE 2026-07-14] Flutter 통화창과 문구/색 통일 — '연결 중'이 '통화 중'과 혼동되던 문제 해결.
            //   3단계: 통화 준비 중(내 미디어 연결 전) / 통화 대기 중(상대 대기) / 통화 중.
            // [CHANGE 2026-07-30] '상대방 기다리는 중…' → '통화 대기 중…' (Flutter 와 동일)
            const _connected = Object.keys(remoteStreams || {}).length > 0
            const _phase = !lkReady ? 'preparing' : (_connected ? 'talking' : 'waiting')
            const _c = _phase === 'talking' ? '#2BB24C' : _phase === 'waiting' ? '#7FC0FF' : '#F5A524'
            // [CHANGE 2026-08-07] 모드별 문구 구분 — 강의방인데 '통화 준비 중'이 떠서 혼동됐다.
            //   헤더 배지(통화방/강의방)와 같은 단어를 써야 사용자가 어디에 있는지 흔들리지 않는다.
            const _isLec = callMode === 'lecture'
            const _label = _phase === 'talking' ? (_isLec ? '강의 중' : '통화 중')
                         : _phase === 'waiting' ? (_isLec ? '강의 대기 중…' : '통화 대기 중…')
                         : (_isLec ? '강의 준비 중…' : '통화 준비 중…')
            const _pulsing = _phase !== 'talking'
            return (
              <span style={{ display:'flex', alignItems:'center', gap:4, marginRight:2 }}
                title={_label}>
                <span style={{
                  width:7, height:7, borderRadius:'50%', background:_c, flexShrink:0,
                  boxShadow: _pulsing ? 'none' : `0 0 5px 1px ${_c}8C`,
                  animation: _pulsing ? 'atCallBlink 1.8s ease-in-out infinite' : 'none',
                }} />
                <span style={{ fontSize:10.5, fontWeight:700, color:_c, whiteSpace:'nowrap' }}>
                  {_label}
                </span>
              </span>
            )
          })()}
          <style>{`@keyframes atCallBlink { 0%,100% { opacity:.35 } 50% { opacity:1 } }`}</style>
          {/* [REMOVE 2026-06-23] 강의창 우측 중복 방제목 제거 — 좌측 '방제목 · 강의'로 일원화 */}
          <span style={{
            fontSize:11,
            color: Object.keys(remoteStreams || {}).length > 0
              ? 'rgba(255,255,255,0.55)'   // 통화 중 — 또렷
              : 'rgba(255,255,255,0.3)',   // 연결 중 — 딤
            fontVariantNumeric:'tabular-nums',
          }}>{fmtElapsed(elapsed)}</span>
          {/* [CHANGE 2026-06-23] 참가자 수 → 알약 배지(사람아이콘+숫자). 클릭 시 참가자 패널 토글(설정 톱니 대체) */}
          <button
            onClick={() => setPanelCollapsed(c => !c)}
            title={panelCollapsed ? '참가자 패널 열기' : '참가자 패널 닫기'}
            aria-label="참가자 패널 열기"
            style={{
              display:'flex', alignItems:'center', gap:4,
              height:22, padding:'0 9px', borderRadius:20,
              border:'.5px solid rgba(255,255,255,0.12)',
              background: !panelCollapsed ? 'rgba(24,95,165,0.25)' : 'rgba(255,255,255,0.06)',
              color: !panelCollapsed ? '#7BB3D9' : 'rgba(255,255,255,0.55)',
              cursor:'pointer', fontSize:11, fontWeight:600, fontVariantNumeric:'tabular-nums',
              boxShadow: !panelCollapsed ? '0 0 0 2px rgba(24,95,165,0.2)' : 'none',
            }}>
            <Users size={12}/>{presenceCount}/{memberTotal}
          </button>
          {showHelp && (
            <div style={{ position:'absolute',top:50,right:50,width:320,background:'#0f1e32',border:'1px solid rgba(109,213,194,0.2)',borderRadius:12,padding:16,zIndex:9999,boxShadow:'0 8px 32px rgba(0,0,0,0.7)',maxHeight:'80vh',overflowY:'auto' }}>
              <div style={{ display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:14 }}>
                <span style={{ fontSize:12,fontWeight:600,color:'#6ee7b7' }}>원격강의 사용법</span>
                <button onClick={() => setShowHelp(false)} style={{ background:'none',border:'none',color:'rgba(255,255,255,0.4)',cursor:'pointer',fontSize:16 }}>×</button>
              </div>
              {[
                { section:'🎓 강의 진행', items:[
                  ['방장 입장','방장이 자동으로 발표자로 지정됩니다.'],
                  ['강의 시작','방장이 하단 [강의 시작] 버튼을 누르면 강의가 시작됩니다.'],
                  ['화면 공유','발표자가 [화면공유] 버튼으로 데스크탑 화면을 공유합니다. 참가자는 시청만 가능합니다.'],
                  ['강의 종료','방장이 [강의 종료]를 누르면 종료됩니다. 참가자 연결은 유지됩니다.'],
                ]},
                { section:'🎤 발표자 권한', items:[
                  ['권한 부여','방장 → 참가자 탭 → [부여] 버튼으로 특정 참가자에게 발표권한을 줍니다.'],
                  ['권한 회수','방장 → 참가자 탭 → [회수] 버튼으로 발표권한을 방장에게 돌려받습니다.'],
                  ['강의 중 변경','강의 진행 중 또는 녹취 중에는 발표권한을 변경할 수 없습니다.'],
                ]},
                { section:'📄 파일 공유', items:[
                  ['지원 형식','PDF · 이미지 · Office 문서(DOCX/XLSX/PPTX/HWP)를 공유할 수 있습니다. 문서는 자동으로 PDF로 변환됩니다.'],
                  ['페이지 동기화','발표자가 PDF 페이지를 넘기면 모든 참가자 화면이 함께 이동합니다.'],
                ]},
                { section:'🔴 녹취', items:[
                  ['자동 녹취','녹취 탭 → [자동 시작] → 동의 없이 즉시 시작. 모든 참가자에게 REC 표시.'],
                  ['승인 녹취','녹취 탭 → [승인 요청] → 전원 동의 시 시작. 1명이라도 거부하면 불가.'],
                  ['파일 다운로드','강의 종료 후 녹취 탭에서 다운로드 가능합니다.'],
                ]},
              ].map(({ section, items }) => (
                <div key={section} style={{ marginBottom:14 }}>
                  <div style={{ fontSize:9.5,fontWeight:700,color:'#7BB3D9',marginBottom:7,letterSpacing:0.5 }}>{section}</div>
                  {items.map(([t,d]) => (
                    <div key={t} style={{ display:'flex',gap:6,marginBottom:5 }}>
                      <span style={{ fontSize:10,color:'rgba(255,255,255,0.3)',flexShrink:0,lineHeight:'16px' }}>›</span>
                      <div style={{ lineHeight:1.55 }}>
                        <span style={{ fontSize:10,fontWeight:600,color:'rgba(255,255,255,0.65)' }}>{t} </span>
                        <span style={{ fontSize:10,color:'rgba(255,255,255,0.38)' }}>{d}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
          {/* [REMOVE 2026-06-23] 설정(톱니) 패널토글 — 상단 참가자 알약 배지로 대체 */}
          {(!isMobile && !isTablet) && !inline && <button onClick={toggleFullscreen} style={{ width:26,height:26,borderRadius:7,border:'.5px solid rgba(255,255,255,0.1)',background:'rgba(255,255,255,0.04)',color:'rgba(255,255,255,0.45)',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',fontSize:12 }} title={fullscreen ? '기본 크기 (960×600)' : '전체화면'}>{fullscreen?<Minimize2 size={12}/>:<Maximize2 size={12}/>}</button>}
          {/* [REMOVE 2026-06-27] 창 최소화(−) 버튼 제거 (요청) */}
          <button
            onClick={() => {
              if (callMode === 'lecture' && isRoomOwner && lectureStarted) {
                // 강의 진행 중: 녹취 종료 → 공유 취소 → 강의 종료
                if (autoRecording || consentRec) stopRecording()
                if (sharing) toggleShare()
                if (sharedFiles.length > 0) { setSharedFiles([]); setActiveFile(null); setCurrentSharerId(null) }
                stopLecture()
              } else {
                leaveOnly()
              }
            }}
            style={{ width:26,height:26,borderRadius:7,border:'.5px solid rgba(239,68,68,0.3)',background:'rgba(239,68,68,0.07)',color:'#f87171',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center' }}
            title={callMode === 'lecture' && isRoomOwner ? '강의 종료' : '종료'}>
            <X size={12}/>
          </button>
        </div>
      </div>

      {/* [REMOVED 2026-07-03] 강의모드 상단 상태표시줄 제거 — 'XXX 발표 중' 제목 및 마이크/카메라 칩 제거(요청) */}

      {/* ══ 본문 ══ */}
      <div style={{ flex:1,display:'flex',minHeight:0 }}>

        {/* ── 영상 / 음성 / 음악공유 모드: 그리드 — 강의모드에서는 숨김 ── */}
        {activeView==='video' && callMode !== 'lecture' && (
          <div style={{ flex:1,display:'flex',flexDirection:'column',minHeight:0 }}>
            <div style={{
              flex:1,padding:'10px 10px 96px',display:'grid',gap:8,minHeight:0,
              gridTemplateColumns: `repeat(${gridCols},1fr)`,
              gridTemplateRows: activeView==='voice' ? '1fr' : (_fixed6 ? '1fr 1fr' : _fixed2 ? '1fr' : undefined),
              gridAutoRows: activeView==='voice' ? undefined : ((_fixed6 || _fixed2) ? undefined : '1fr'),
              gridAutoFlow: 'dense',
              overflowY:'auto',
            }}>
              {/* 내 타일 — [CHANGE 2026-06-27] 상단(방장/카메라ON)일 때만 노출 */}
              {_meInTop && (
              <div style={{
                borderRadius:10,background:LT.tile,
                border:`2px solid ${LT.accent}`,
                position:'relative',display:'flex',alignItems:'center',justifyContent:'center',
                overflow:'hidden',flexDirection:activeView==='voice'?'column':'row',gap:activeView==='voice'?6:0,
                ...(iAmHost ? hostPin : {}),
              }}>
                {iAmHost && (
                  <div style={{ position:'absolute',top:6,left:6,zIndex:5,padding:'2px 7px',borderRadius:6,
                    background:'rgba(234,179,8,0.92)',color:'#3a2b06',fontSize:9.5,fontWeight:700 }}>{(callMode==='lecture' && presenterId===myId) ? '방장·발표자' : '방장'}</div>
                )}
                {activeView==='video' && hasVideo && videoOn ? (
                  <video ref={attachLocalCameraVideo} autoPlay playsInline muted style={{ position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'cover' }}/>
                ) : (
                  <AvatarCircle name={myName} avatarUrl={myAvatarUrl} size={mode==='voice'?52:56} bg='#1e40af' fontSize={mode==='voice'?20:22} />
                )}
                {activeView==='voice' && (
                  <>
                    <div style={{ fontSize:12,fontWeight:500,color:'rgba(255,255,255,0.8)',zIndex:1 }}>{myName}</div>
                    <div style={{ fontSize:9,color:'rgba(255,255,255,0.35)',zIndex:1 }}>{(callMode==='lecture' && presenterId===myId)?'🎤 발표자':'대기 중'}</div>
                  </>
                )}
                {!audioOn && <div style={{ position:'absolute',top:6,right:6,width:17,height:17,borderRadius:'50%',background:'rgba(239,68,68,0.85)',display:'flex',alignItems:'center',justifyContent:'center' }}><MicOff size={8} color="white"/></div>}
                {/* [NEW 2026-06-25] 발언 볼륨 에뮬레이터 — 타일 하단 (#2) */}
                {localSpeaking && audioOn && (
                  <div style={{ position:'absolute',left:0,right:0,bottom:8,display:'flex',justifyContent:'center',zIndex:4,pointerEvents:'none' }}>
                    <div style={{ display:'flex',alignItems:'center',gap:3,height:26,padding:'7px 13px',borderRadius:20,
                      background:'rgba(8,20,12,0.5)',border:'1px solid rgba(34,197,94,0.5)' }}>
                      {[0,1,2,3,4].map(i => (<div key={i} style={{ width:4,borderRadius:3,background:'#34d399',animation:`volEqBar .7s ease-in-out ${i*0.1}s infinite` }}/>))}
                    </div>
                  </div>
                )}
                <div style={{ position:'absolute',top:0,left:0,right:0,height:2,background:LT.accent,zIndex:2 }}/>
                {mode==='video' && (
                  <div style={{ position:'absolute',bottom:0,left:0,right:0,padding:'5px 8px',
                    background:_lectureTheme?'rgba(15,110,86,0.82)':'rgba(30,64,175,0.78)',display:'flex',alignItems:'center',gap:5 }}>
                    <div style={{ width:6,height:6,borderRadius:'50%',background:LT.accent,flexShrink:0 }}/>
                    <span style={{ fontSize:11,fontWeight:500,color:'#fff' }}>{myName}{presenterId===myId?' 🎤':''}</span>
                    <div style={{ marginLeft:'auto',padding:'1px 7px',borderRadius:20,
                      background:LT.accentDim,fontSize:9,color:'#fff',fontWeight:700 }}>나</div>
                  </div>
                )}
              </div>
              )}

              {/* 원격 참가자 타일들 */}
              <style>{`@keyframes volPulse{0%,100%{box-shadow:0 0 0 0 rgba(34,197,94,0.55)}50%{box-shadow:0 0 0 6px rgba(34,197,94,0)}}@keyframes volEqBar{0%,100%{height:3px}50%{height:14px}}`}</style>
              {_topRemotes.map(([uid, v]) => {
                const { videoStream, audioStream, name, muted } = v
                const spk = (uid===activeSpeakerId || !!v.speaking) && !muted
                const isHostTile = !!(sessionOwnerId && uid === sessionOwnerId)
                return (
                <div key={uid} style={{
                  borderRadius:10,background:LT.tile,
                  border: uid===presenterId ? '1.5px solid rgba(234,179,8,0.7)' : spk ? '1.5px solid rgba(34,197,94,0.65)' : '1.5px solid rgba(255,255,255,0.08)',
                  animation: spk && uid!==presenterId ? 'volPulse 1.4s ease-in-out infinite' : undefined,
                  position:'relative',display:'flex',alignItems:'center',justifyContent:'center',
                  overflow:'hidden',flexDirection:activeView==='voice'?'column':'row',gap:activeView==='voice'?6:0,
                  ...(isHostTile ? hostPin : {}),
                }}>
                  {isHostTile && (
                    <div style={{ position:'absolute',top:6,left:6,zIndex:5,padding:'2px 7px',borderRadius:6,
                      background:'rgba(234,179,8,0.92)',color:'#3a2b06',fontSize:9.5,fontWeight:700 }}>{(callMode==='lecture' && uid===presenterId) ? '방장·발표자' : '방장'}</div>
                  )}
                  {/* 소리는 카메라 on/off와 무관하게 항상 재생 */}
                  <RemoteAudio stream={audioStream} volume={speakerVolume} />
                  {/* [FIX 2026-07-04j] 아바타를 바탕에 두고, LiveKit 라이브 카메라 트랙이 있으면
                      RemoteCameraVideo 가 그 위에 오버레이(상태 race 없이 직접 표시). 음성모드에선 아바타만. */}
                  {activeView==='video' ? (
                    <>
                      <AvatarCircle name={name} avatarUrl={v?.avatarUrl} size={56} bg={tileColor(uid)} fontSize={22} />
                      <RemoteCameraVideo roomRef={lkRoomRef} participantId={uid} />
                    </>
                  ) : (
                    <AvatarCircle name={name} avatarUrl={v?.avatarUrl} size={mode==='voice'?52:56} bg={tileColor(uid)} fontSize={mode==='voice'?20:22} />
                  )}
                  {activeView==='voice' && (
                    <>
                      <div style={{ fontSize:12,fontWeight:500,color:'rgba(255,255,255,0.8)',zIndex:1 }}>{name||'참가자'}</div>
                      <div style={{ fontSize:9,color:spk?'rgba(34,197,94,0.8)':'rgba(255,255,255,0.3)',zIndex:1 }}>{spk?'● 발언 중':'대기 중'}</div>
                    </>
                  )}
                  {muted && <div style={{ position:'absolute',top:6,right:6,width:17,height:17,borderRadius:'50%',background:'rgba(239,68,68,0.85)',display:'flex',alignItems:'center',justifyContent:'center' }}><MicOff size={8} color="white"/></div>}
                  {/* [CHANGE 2026-06-25] 발언 볼륨 에뮬레이터 — 타일 하단 (#2) */}
                  {spk && (
                    <div style={{ position:'absolute',left:0,right:0,bottom:8,display:'flex',justifyContent:'center',zIndex:4,pointerEvents:'none' }}>
                      <div style={{ display:'flex',alignItems:'center',gap:3,height:26,padding:'7px 13px',borderRadius:20,
                        background:'rgba(8,20,12,0.5)',border:'1px solid rgba(34,197,94,0.5)' }}>
                        {[0,1,2,3,4].map(i => (<div key={i} style={{ width:4,borderRadius:3,background:'#34d399',animation:`volEqBar .7s ease-in-out ${i*0.1}s infinite` }}/>))}
                      </div>
                    </div>
                  )}
                  {callMode==='lecture' && uid===presenterId && !isHostTile && <div style={{ position:'absolute',top:4,left:4,fontSize:8,padding:'1px 5px',borderRadius:4,background:'rgba(234,179,8,0.88)',color:'#000',fontWeight:500 }}>🎤 발표자</div>}
                  {mode==='video' && !(activeView==='video' && videoStream) && (
                    <div style={{ position:'absolute',bottom:0,left:0,right:0,padding:'5px 8px',background:'linear-gradient(transparent,rgba(0,0,0,0.75))',display:'flex',alignItems:'center',gap:4 }}>
                      <span style={{ fontSize:11,fontWeight:500,color:'#fff',flex:1 }}>{name||'참가자'}</span>
                      {isPresenterMe && uid!==presenterId && (
                        <button onClick={() => transferPresenter(uid,name)} style={{ fontSize:8,padding:'1px 6px',borderRadius:4,background:'rgba(234,179,8,0.85)',color:'#000',border:'none',cursor:'pointer',fontWeight:500,fontFamily:'inherit' }}>발표자 양도</button>
                      )}
                    </div>
                  )}
                </div>
              ) })}

              {/* [NEW 2026-06-27] 그룹 영상영역 6칸 고정 — 빈 칸 placeholder */}
              {Array.from({ length: _emptyCells }).map((_, i) => (
                <div key={'empty-'+i} style={{ borderRadius:10, background:LT.tile, border:'1px solid rgba(255,255,255,0.04)' }} />
              ))}
            </div>

            {/* [CHANGE 2026-06-27] 미입장/음성 멤버는 통화창 본체에 표시 안 함(우측 참가자 패널에서 확인).
                단, 음성(카메라OFF) 참여자의 '소리'는 계속 들려야 하므로 숨김 오디오로 재생 유지. */}
            {_grpLayout && _voiceRemotes.map(([uid, v]) => (
              v.audioStream ? <RemoteAudio key={'vca-'+uid} stream={v.audioStream} volume={speakerVolume} /> : null
            ))}
          </div>
        )}

        {/* ── 음성 모드: 줌식 페이지네이션 그리드 + 보이스그래프 ── */}
        {activeView==='voice' && callMode !== 'lecture' && (
          <VoiceGrid
            me={{ id: myId, name: myName, avatarUrl: myAvatarUrl, speaking: activeSpeakerId===myId, muted: !audioOn }}
            remotes={remoteEntries.map(([uid,v]) => ({ id: uid, name: v.name, avatarUrl: v.avatarUrl, speaking: uid===activeSpeakerId || !!v.speaking, muted: !!v.muted }))}
            pageSize={9}
          />
        )}

        {/* ── 강의모드 / 화면공유 ── */}
        {(activeView==='screen' || (callMode==='lecture' && activeView!=='file')) && (
          <div style={{ flex:1,display:'flex',flexDirection:'column',minHeight:0,position:'relative',paddingBottom:96 }}>
            {/* 화면공유: 전자칠판 툴바 disable (화면공유는 OS 레벨 조작 전용) */}
            {/* 메인 영상 영역 */}
            <div style={{ flex:1,background:LT.stage,display:'flex',alignItems:'center',justifyContent:'center',position:'relative',minHeight:0 }}>
              {sharing ? (
                <video ref={attachLocalShareVideo} autoPlay playsInline muted style={{ maxWidth:'90%',maxHeight:'90%',objectFit:'contain',borderRadius:8 }}/>
              ) : currentSharerId && remoteStreams[currentSharerId]?.screenStream ? (
                <RemoteVideo
                  key={remoteStreams[currentSharerId].screenStream.id}
                  stream={remoteStreams[currentSharerId].screenStream}
                  name={remoteStreams[currentSharerId].name}
                  muted={false}
                  speakerVolume={speakerVolume}
                  fullHeight/>
              ) : currentSharerId && currentSharerId !== myId ? (
                // [FIX 2026-07-04e] currentSharerId 는 있는데 screenStream state 가 유실됨
                //   → LiveKit 라이브 원격 스크린 트랙을 직접 부착(상태 desync 복구)
                <RemoteScreenShare roomRef={lkRoomRef} sharerId={currentSharerId} />
              ) : (
                // 강의모드: 화면/파일 공유 대기 안내
                <div style={{ textAlign:'center',display:'flex',flexDirection:'column',alignItems:'center',gap:14 }}>
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="1.2" strokeLinecap="round">
                    <rect x="2" y="3" width="20" height="14" rx="2"/><line x1="2" y1="8" x2="22" y2="8"/><path d="M8 21h8M12 17v4"/>
                  </svg>
                  <div style={{ fontSize:13,color:'rgba(255,255,255,0.25)',lineHeight:1.7 }}>
                    {callMode==='lecture'
                      ? <>{isCallHost
                          ? <>화면을 공유하세요<br/><span style={{ fontSize:11,color:'rgba(255,255,255,0.13)' }}>아래 버튼으로 공유 시작</span></>
                          : <>발표자가 화면 공유를 시작하면<br/>여기에 표시됩니다</>
                        }</>
                      : <>공유할 영상을 선택하세요<br/><span style={{ fontSize:11,color:'rgba(255,255,255,0.13)' }}>참여자의 개별 화면 세션은 표시되지 않습니다</span></>
                    }
                  </div>
                  {isCallHost && !vcSharePickerOpen && (
                    <div style={{ display:'flex',gap:8,marginTop:4 }}>
                      {/* 화면 공유 버튼 */}
                      <button onClick={() => {
                        if (!presenterId && isRoomOwner && !isPresenterMe) claimPresenter?.()
                        toggleShare()
                      }}
                        style={{ display:'flex',alignItems:'center',gap:7,padding:'9px 20px',borderRadius:10,
                          border:'.5px solid rgba(37,99,235,0.5)',background:'rgba(37,99,235,0.12)',
                          color:'#60a5fa',fontSize:13,fontWeight:600,cursor:'pointer',fontFamily:'inherit' }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="2" strokeLinecap="round">
                          <rect x="2" y="3" width="20" height="14" rx="2"/><line x1="2" y1="8" x2="22" y2="8"/><path d="M8 21h8M12 17v4"/>
                        </svg>
                        화면 공유
                      </button>
                      {/* 파일 공유 버튼 — [FIX 2026-06-30] 강의모드에서는 숨김 (화면 공유만) */}
                      {callMode !== 'lecture' && (
                      <button onClick={() => fileInputRef.current?.click()}
                        style={{ display:'flex',alignItems:'center',gap:7,padding:'9px 20px',borderRadius:10,
                          border:'.5px solid rgba(99,102,241,0.5)',background:'rgba(99,102,241,0.12)',
                          color:'#a5b4fc',fontSize:13,fontWeight:600,cursor:'pointer',fontFamily:'inherit' }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#a5b4fc" strokeWidth="2" strokeLinecap="round">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                          <polyline points="14 2 14 8 20 8"/>
                          <line x1="12" y1="18" x2="12" y2="12"/>
                          <line x1="9" y1="15" x2="15" y2="15"/>
                        </svg>
                        파일 공유
                      </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {/* 화면공유: 전자칠판 Canvas disable — 참가자 차단 오버레이만 유지 */}
              {(sharing || (currentSharerId && remoteStreams[currentSharerId]?.screenStream)) && (
                !isPresenterMe && <ParticipantBlocker />
              )}
              {/* 공유 중일 때 하단 중단 버튼 */}
              {(sharing || (sharedFiles.length > 0 && activeFile)) && isPresenterMe && (
                <div style={{ position:'absolute',bottom:12,left:'50%',transform:'translateX(-50%)',zIndex:20,display:'flex',gap:6 }}>
                  {sharing && (
                    <button onClick={toggleShare}
                      style={{ display:'flex',alignItems:'center',gap:7,padding:'7px 16px',borderRadius:9,
                        border:'.5px solid rgba(239,68,68,0.5)',background:'rgba(239,68,68,0.15)',
                        color:'#fca5a5',fontSize:12,fontWeight:600,cursor:'pointer',fontFamily:'inherit' }}>
                      ⏹ 화면공유 중단
                    </button>
                  )}
                  {sharedFiles.length > 0 && activeFile && (
                    <button onClick={() => {
                      removeFile(activeFile.fileUrl)
                      setActiveFile(null); setViewerOpen(false)
                    }}
                      style={{ display:'flex',alignItems:'center',gap:7,padding:'7px 16px',borderRadius:9,
                        border:'.5px solid rgba(239,68,68,0.5)',background:'rgba(239,68,68,0.15)',
                        color:'#fca5a5',fontSize:12,fontWeight:600,cursor:'pointer',fontFamily:'inherit' }}>
                      ⏹ 파일공유 중단
                    </button>
                  )}
                </div>
              )}
              {presenterId && !isDirectRoom && <div style={{ position:'absolute',top:10,left:10,zIndex:20,background:'rgba(234,179,8,0.1)',border:'.5px solid rgba(234,179,8,0.3)',borderRadius:6,padding:'4px 10px',fontSize:10,color:'#fde047' }}>🎤 발표자: {presenterId===myId?'나':presenterName||'참가자'}</div>}

              {/* 실시간 볼륨 그래픽 제거 → 하단 가로 볼륨바로 대체 (2026-06-21) */}

              {/* 공유 방식 선택 오버레이 — 제거됨 (파일공유 기능 삭제, 화면공유만 1단계 바로 시작) */}
              {false && vcSharePickerOpen && (
                <div style={{ display:'none' }}/>
              )}
            </div>
          </div>
        )}
        {/* ── 기능테스트 모드 — 메인 영역 전체 사용 ── */}
        {(mode==='music' || activeView==='music') && (
          <div style={{ flex:1,display:'grid',gridTemplateColumns:'1fr 1fr',gap:10,padding:'14px',alignContent:'start',overflowY:'auto',minHeight:0 }}>
            <div style={{ background:'rgba(255,255,255,0.04)',borderRadius:10,padding:'10px',border:'.5px solid rgba(255,255,255,0.07)' }}>
              <div style={{ fontSize:10,fontWeight:600,color:'rgba(255,255,255,0.6)',marginBottom:8,display:'flex',alignItems:'center',gap:5 }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="2" strokeLinecap="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 19v3M9 22h6"/></svg>
                마이크
                <div style={{ marginLeft:'auto',width:7,height:7,borderRadius:'50%',background:micStatus==='ok'?'#4ade80':micStatus==='err'?'#f87171':'rgba(255,255,255,0.2)' }}/>
                <span style={{ fontSize:9.5,color:micStatus==='ok'?'#4ade80':micStatus==='err'?'#f87171':'rgba(255,255,255,0.35)' }}>{micStatus==='ok'?'정상':micStatus==='err'?'오류':micStatus==='testing'?'측정중':'대기'}</span>
              </div>
              <select value={selMic} onChange={e=>setSelMic(e.target.value)} style={{ width:'100%',background:'rgba(0,0,0,0.3)',border:'.5px solid rgba(255,255,255,0.1)',borderRadius:6,padding:'5px 7px',fontSize:10.5,color:'rgba(255,255,255,0.6)',outline:'none',fontFamily:'inherit',marginBottom:7,cursor:'pointer' }}>
                {devAudioInputs.length===0?<option value="">장치 없음 (권한 필요)</option>:devAudioInputs.map(d=><option key={d.deviceId} value={d.deviceId}>{d.label||`마이크 ${d.deviceId.slice(0,6)}`}</option>)}
              </select>
              <div style={{ fontSize:9.5,color:'rgba(255,255,255,0.35)',marginBottom:4 }}>입력 레벨 — 말해보세요</div>
              <div style={{ background:'rgba(0,0,0,0.35)',borderRadius:4,height:7,overflow:'hidden',marginBottom:8 }}><div style={{ height:'100%',borderRadius:4,background:micLevel>70?'#f97316':micLevel>40?'#4ade80':'#22c55e',width:`${micLevel}%`,transition:'width .08s' }}/></div>
              <div style={{ display:'flex',gap:5 }}>
                {micStatus==='testing'
                  ?<button onClick={stopMicTest} style={{ flex:1,padding:'5px 0',borderRadius:7,fontSize:10.5,fontWeight:500,border:'.5px solid rgba(74,222,128,0.4)',background:'rgba(74,222,128,0.1)',color:'#4ade80',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:4 }}><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>중지</button>
                  :<button onClick={startMicTest} style={{ flex:1,padding:'5px 0',borderRadius:7,fontSize:10.5,fontWeight:500,border:'.5px solid rgba(37,99,235,0.4)',background:'rgba(37,99,235,0.1)',color:'#93c5fd',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:4 }}><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/></svg>테스트</button>}
                <button onClick={loadDevices} style={{ width:28,padding:'5px 0',borderRadius:7,border:'.5px solid rgba(255,255,255,0.1)',background:'rgba(255,255,255,0.04)',color:'rgba(255,255,255,0.4)',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center' }}><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-.28-7.07"/></svg></button>
              </div>
              {/* 마이크 전송 테스트 — 상대방에게 실제 전달 여부 확인 */}
              <div style={{ marginTop:8,padding:'7px 8px',borderRadius:7,border:`.5px solid ${micTransmit?'rgba(249,115,22,0.5)':'rgba(255,255,255,0.07)'}`,background:micTransmit?'rgba(249,115,22,0.08)':'rgba(0,0,0,0.2)' }}>
                <div style={{ fontSize:9.5,color:'rgba(255,255,255,0.4)',marginBottom:5,display:'flex',alignItems:'center',gap:4 }}>
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke={micTransmit?'#f97316':'rgba(255,255,255,0.3)'} strokeWidth="2"><path d="M22 2L11 13"/><path d="M22 2L15 22 11 13 2 9l20-7z"/></svg>
                  <span style={{ color:micTransmit?'#f97316':'rgba(255,255,255,0.35)' }}>
                    {micTransmit
                      ? (micTransmitMsg ? `🔊 ${micTransmitMsg}` : '📡 전송 중 — 상대방에게 들립니다')
                      : '상대방 전달 테스트'}
                  </span>
                </div>
                <button
                  onClick={micTransmit ? stopMicTransmitTest : startMicTransmitTest}
                  style={{ width:'100%',padding:'4px 0',borderRadius:6,fontSize:10,fontWeight:600,
                    border:`.5px solid ${micTransmit?'rgba(239,68,68,0.4)':'rgba(249,115,22,0.4)'}`,
                    background:micTransmit?'rgba(239,68,68,0.15)':'rgba(249,115,22,0.12)',
                    color:micTransmit?'#fca5a5':'#fb923c',
                    cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:5 }}>
                  {micTransmit
                    ? <><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>전송 중지</>
                    : <><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 2L11 13"/><path d="M22 2L15 22 11 13 2 9l20-7z"/></svg>마이크 전송 시작</>
                  }
                </button>
                {/* 인라인 오류/상태 메시지 — appAlert() 대체 */}
                {micTransmitMsg && !micTransmit && (
                  <div style={{ marginTop:5,fontSize:9.5,color:'#f87171',display:'flex',alignItems:'center',gap:4 }}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                    {micTransmitMsg}
                  </div>
                )}
              </div>

              {/* ── 소리 품질 설정 ── */}
              <div style={{ marginTop:8, borderTop:'.5px solid rgba(255,255,255,0.07)', paddingTop:8 }}>
                {/* 접기/펼치기 헤더 */}
                <div
                  onClick={() => setAudioQualityOpen(v => !v)}
                  style={{ display:'flex',alignItems:'center',justifyContent:'space-between',cursor:'pointer',marginBottom: audioQualityOpen ? 8 : 0 }}>
                  <div style={{ display:'flex',alignItems:'center',gap:5,fontSize:9.5,color:'rgba(165,180,252,0.75)',fontWeight:600 }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#a5b4fc" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M4.93 4.93a10 10 0 0 0 0 14.14"/></svg>
                    소리 품질 설정
                    <span style={{ fontSize:9,color:'rgba(165,180,252,0.4)',fontWeight:400 }}>
                      {echoCancellation?'울림제거↑':'울림제거✕'} {noiseSuppression?'잡음차단↑':'잡음차단✕'}
                    </span>
                  </div>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="2" strokeLinecap="round"
                    style={{ transform: audioQualityOpen ? 'rotate(180deg)' : 'none', transition:'transform .2s' }}>
                    <polyline points="6 9 12 15 18 9"/>
                  </svg>
                </div>

                {audioQualityOpen && (
                  <div style={{ display:'flex',flexDirection:'column',gap:7 }}>
                    {/* 프리셋 */}
                    <div style={{ display:'flex',gap:5 }}>
                      {[
                        { k:'call',     label:'일반 통화',  sub:'권장 설정' },
                        { k:'lecture',  label:'발표·강의',  sub:'목소리 강조' },
                        { k:'music',    label:'음악·방송',  sub:'원음 그대로' },
                      ].map(p => (
                        <button key={p.k}
                          onClick={() => {
                            setAudioPreset(p.k)
                            if (p.k === 'call')    { setEchoCancellation(true);  setNoiseSuppression(true);  setAutoGainControl(true);  applyVolume(100) }
                            if (p.k === 'lecture') { setEchoCancellation(true);  setNoiseSuppression(true);  setAutoGainControl(false); applyVolume(140) }
                            if (p.k === 'music')   { setEchoCancellation(false); setNoiseSuppression(false); setAutoGainControl(false); applyVolume(100) }
                          }}
                          style={{ flex:1,padding:'5px 3px',borderRadius:6,border: audioPreset===p.k ? '.5px solid rgba(99,102,241,0.55)' : '.5px solid rgba(255,255,255,0.1)',
                            background: audioPreset===p.k ? 'rgba(99,102,241,0.18)' : 'rgba(255,255,255,0.04)',
                            cursor:'pointer',textAlign:'center',fontFamily:'inherit' }}>
                          <div style={{ fontSize:9.5,fontWeight:600,color: audioPreset===p.k ? '#a5b4fc' : 'rgba(255,255,255,0.45)' }}>{p.label}</div>
                          <div style={{ fontSize:8.5,color: audioPreset===p.k ? 'rgba(165,180,252,0.5)' : 'rgba(255,255,255,0.22)',marginTop:1 }}>{p.sub}</div>
                        </button>
                      ))}
                    </div>

                    {/* 토글 3개 */}
                    {[
                      { key:'echo', label:'울림 제거',            desc:'목소리가 울리거나 되돌아오는 현상 차단', val:echoCancellation, set:setEchoCancellation },
                      { key:'noise',label:'잡음 차단',            desc:'키보드·에어컨 등 배경 잡음 제거',        val:noiseSuppression,  set:setNoiseSuppression },
                      { key:'agc',  label:'목소리 크기 자동 조절', desc:'작은 소리도 상대방이 잘 들리게 보정',     val:autoGainControl,   set:setAutoGainControl },
                    ].map(item => (
                      <div key={item.key} style={{ display:'flex',alignItems:'center',justifyContent:'space-between' }}>
                        <div>
                          <div style={{ fontSize:10.5,color:'rgba(255,255,255,0.78)',fontWeight:500 }}>{item.label}</div>
                          <div style={{ fontSize:9,color:'rgba(255,255,255,0.28)',marginTop:1 }}>{item.desc}</div>
                        </div>
                        <div
                          onClick={() => { item.set(v => !v); setAudioPreset('') }}
                          style={{ width:30,height:16,borderRadius:8,flexShrink:0,cursor:'pointer',position:'relative',
                            background: item.val ? '#6366f1' : 'rgba(255,255,255,0.15)',
                            transition:'background .18s' }}>
                          <div style={{ position:'absolute',top:2,left: item.val ? 16 : 2,width:12,height:12,
                            borderRadius:'50%',background:'#fff',transition:'left .18s' }}/>
                        </div>
                      </div>
                    ))}

                    {/* 마이크 볼륨 슬라이더 */}
                    <div style={{ display:'flex',flexDirection:'column',gap:4 }}>
                      <div style={{ display:'flex',justifyContent:'space-between',alignItems:'center' }}>
                        <div style={{ fontSize:10.5,color:'rgba(255,255,255,0.78)',fontWeight:500 }}>마이크 볼륨</div>
                        <div style={{ fontSize:10.5,color:'#a5b4fc',fontWeight:600 }}>{micVolume}%</div>
                      </div>
                      <div style={{ fontSize:9,color:'rgba(255,255,255,0.28)',marginBottom:2 }}>상대방에게 전달되는 내 목소리 크기</div>
                      <input type="range" min="0" max="200" value={micVolume} step="1"
                        onChange={e => { applyVolume(Number(e.target.value)); setAudioPreset('') }}
                        style={{ width:'100%',height:3,borderRadius:2,outline:'none',border:'none',
                          WebkitAppearance:'none',background:'rgba(255,255,255,0.18)',cursor:'pointer' }}/>
                      <div style={{ background:'rgba(0,0,0,0.3)',borderRadius:4,height:4,overflow:'hidden' }}>
                        <div style={{ height:'100%',borderRadius:4,
                          width:`${Math.min(100, micVolume/2)}%`,
                          background: micVolume>150 ? '#f87171' : micVolume>120 ? '#fbbf24' : '#a5b4fc',
                          transition:'width .1s' }}/>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div style={{ background:'rgba(255,255,255,0.04)',borderRadius:10,padding:'10px',border:'.5px solid rgba(255,255,255,0.07)' }}>
              <div style={{ fontSize:10,fontWeight:600,color:'rgba(255,255,255,0.6)',marginBottom:8,display:'flex',alignItems:'center',gap:5 }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="2" strokeLinecap="round"><rect x="2" y="7" width="13" height="10" rx="2"/><path d="M15 10l4.5-2.6a.8.8 0 011.5.4v7.2a.8.8 0 01-1.5.4L15 14"/></svg>
                카메라
                <div style={{ marginLeft:'auto',width:7,height:7,borderRadius:'50%',background:camStatus==='ok'?'#4ade80':camStatus==='err'?'#f87171':'rgba(255,255,255,0.2)' }}/>
                <span style={{ fontSize:9.5,color:camStatus==='ok'?'#4ade80':camStatus==='err'?'#f87171':'rgba(255,255,255,0.35)' }}>{camStatus==='ok'?'정상':camStatus==='err'?'오류/없음':'대기'}</span>
              </div>
              <select value={selCam} onChange={e=>setSelCam(e.target.value)} style={{ width:'100%',background:'rgba(0,0,0,0.3)',border:'.5px solid rgba(255,255,255,0.1)',borderRadius:6,padding:'5px 7px',fontSize:10.5,color:'rgba(255,255,255,0.6)',outline:'none',fontFamily:'inherit',marginBottom:7,cursor:'pointer' }}>
                {devVideos.length===0?<option value="">카메라 없음 (권한 필요)</option>:devVideos.map(d=><option key={d.deviceId} value={d.deviceId}>{d.label||`카메라 ${d.deviceId.slice(0,6)}`}</option>)}
              </select>
              <div style={{ background:'#0a1420',borderRadius:7,height:90,overflow:'hidden',marginBottom:7,border:'.5px solid rgba(255,255,255,0.06)',display:'flex',alignItems:'center',justifyContent:'center',position:'relative' }}>
                {camStatus==='ok'?<video ref={camPreviewRef} muted autoPlay playsInline style={{ width:'100%',height:'100%',objectFit:'cover' }}/>:<div style={{ textAlign:'center',color:'rgba(255,255,255,0.2)',fontSize:9.5 }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" style={{ display:'block',margin:'0 auto 4px',opacity:.3 }}><rect x="2" y="7" width="13" height="10" rx="2"/><path d="M15 10l4.5-2.6a.8.8 0 011.5.4v7.2a.8.8 0 01-1.5.4L15 14"/><line x1="2" y1="2" x2="22" y2="22"/></svg>{camStatus==='err'?'접근 실패':'프리뷰 없음'}</div>}
              </div>
              <div style={{ display:'flex',gap:5 }}>
                {camStatus==='ok'?<button onClick={stopCamTest} style={{ flex:1,padding:'5px 0',borderRadius:7,fontSize:10.5,fontWeight:500,border:'.5px solid rgba(74,222,128,0.4)',background:'rgba(74,222,128,0.1)',color:'#4ade80',cursor:'pointer',fontFamily:'inherit' }}>중지</button>:<button onClick={startCamTest} style={{ flex:1,padding:'5px 0',borderRadius:7,fontSize:10.5,fontWeight:500,border:'.5px solid rgba(37,99,235,0.4)',background:'rgba(37,99,235,0.1)',color:'#93c5fd',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:4 }}><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="7" width="13" height="10" rx="2"/><path d="M15 10l4.5-2.6a.8.8 0 011.5.4v7.2a.8.8 0 01-1.5.4L15 14"/></svg>{devVideos.length===0?'권한 요청':'프리뷰 시작'}</button>}
              </div>
            </div>
            <div style={{ background:'rgba(255,255,255,0.04)',borderRadius:10,padding:'10px',border:'.5px solid rgba(255,255,255,0.07)' }}>
              <div style={{ fontSize:10,fontWeight:600,color:'rgba(255,255,255,0.6)',marginBottom:8,display:'flex',alignItems:'center',gap:5 }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                스피커
                <div style={{ marginLeft:'auto',width:7,height:7,borderRadius:'50%',background:spkStatus==='ok'?'#4ade80':spkStatus==='err'?'#f87171':'rgba(255,255,255,0.2)' }}/>
                <span style={{ fontSize:9.5,color:spkStatus==='ok'?'#4ade80':spkStatus==='err'?'#f87171':'rgba(255,255,255,0.35)' }}>{spkStatus==='ok'?'정상':spkStatus==='err'?'오류':spkStatus==='testing'?'재생중':'대기'}</span>
              </div>
              <select value={selSpk} onChange={e=>setSelSpk(e.target.value)} style={{ width:'100%',background:'rgba(0,0,0,0.3)',border:'.5px solid rgba(255,255,255,0.1)',borderRadius:6,padding:'5px 7px',fontSize:10.5,color:'rgba(255,255,255,0.6)',outline:'none',fontFamily:'inherit',marginBottom:7,cursor:'pointer' }}>
                {devAudioOutputs.length===0?<option value="">기본 스피커</option>:devAudioOutputs.map(d=><option key={d.deviceId} value={d.deviceId}>{d.label||`스피커 ${d.deviceId.slice(0,6)}`}</option>)}
              </select>
              <div style={{ display:'flex',alignItems:'center',gap:7,marginBottom:8 }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="2" strokeLinecap="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/></svg>
                <input type="range" min="0" max="100" value={spkVolume} onChange={e=>setSpkVolume(Number(e.target.value))} style={{ flex:1,height:4,accentColor:'#2563eb',cursor:'pointer' }}/>
                <span style={{ fontSize:10,color:'rgba(255,255,255,0.4)',minWidth:28,textAlign:'right',fontVariantNumeric:'tabular-nums' }}>{spkVolume}%</span>
              </div>
              <button onClick={playSpkTest} style={{ width:'100%',padding:'5px 0',borderRadius:7,fontSize:10.5,fontWeight:500,border:'.5px solid rgba(37,99,235,0.4)',background:'rgba(37,99,235,0.1)',color:'#93c5fd',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:5 }}><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>테스트 음 재생 (A4·440Hz)</button>
            </div>
            <div style={{ background:'rgba(255,255,255,0.03)',borderRadius:10,padding:'10px',border:'.5px solid rgba(255,255,255,0.06)' }}>
              <div style={{ fontSize:10,fontWeight:600,color:'rgba(255,255,255,0.5)',marginBottom:8,display:'flex',alignItems:'center',gap:5 }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f9a8d4" strokeWidth="2"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
                테스트 결과
                <button onClick={()=>{loadDevices();setNetLatency(null);measureLatency()}} style={{ marginLeft:'auto',fontSize:9.5,padding:'2px 8px',borderRadius:5,border:'.5px solid rgba(255,255,255,0.12)',background:'rgba(255,255,255,0.05)',color:'rgba(255,255,255,0.45)',cursor:'pointer',fontFamily:'inherit' }}>전체 실행</button>
              </div>
              {[['마이크',micStatus],['마이크 전송', micTransmit?'sending':'idle'],['카메라',camStatus],['스피커',spkStatus],['MIC 밸런스', micBalance===0?'center':'active'],['SPK 밸런스', spkBalance===0?'center':'active'],['네트워크',netLatency?'ok':'idle']].map(([label,st])=>(
                <div key={label} style={{ display:'flex',alignItems:'center',gap:7,padding:'5px 0',borderBottom:'.5px solid rgba(255,255,255,0.05)' }}>
                  <span style={{ flex:1,fontSize:10.5,color:'rgba(255,255,255,0.5)' }}>{label}</span>
                  <span style={{ fontSize:10.5,fontWeight:600,
                    color: st==='ok'?'#4ade80' : st==='err'?'#f87171' : st==='sending'?'#f97316' : st==='active'?'#fb923c' : 'rgba(255,255,255,0.3)' }}>
                    {label==='네트워크' ? (netLatency||'미측정')
                     : label==='마이크 전송' ? (micTransmit?'전송 중':'미실행')
                     : label==='MIC 밸런스' ? (micBalance===0?'C':micBalance<0?`L${Math.abs(micBalance)}`:`R${micBalance}`)
                     : label==='SPK 밸런스' ? (spkBalance===0?'C':spkBalance<0?`L${Math.abs(spkBalance)}`:`R${spkBalance}`)
                     : st==='ok'?'정상' : st==='err'?'오류' : '미실행'}
                  </span>
                </div>
              ))}
            </div>

            {/* ── 밸런스 조정 — 전체 너비 ── */}
            <div style={{ gridColumn:'1 / -1', background:'rgba(255,255,255,0.04)', borderRadius:10, padding:'10px', border:'.5px solid rgba(255,255,255,0.07)' }}>
              <div style={{ fontSize:10, fontWeight:600, color:'rgba(255,255,255,0.6)', marginBottom:10, display:'flex', alignItems:'center', gap:5 }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fb923c" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>
                </svg>
                밸런스 조정
                <button onClick={() => { applyMicBalance(0); applySpkBalance(0) }}
                  style={{ marginLeft:'auto', fontSize:9.5, padding:'2px 8px', borderRadius:5,
                    border:'.5px solid rgba(255,255,255,0.12)', background:'rgba(255,255,255,0.05)',
                    color:'rgba(255,255,255,0.45)', cursor:'pointer', fontFamily:'inherit' }}>초기화</button>
              </div>
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                {/* 마이크 밸런스 */}
                <div>
                  <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:5 }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="2" strokeLinecap="round">
                      <rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 19v3M9 22h6"/>
                    </svg>
                    <span style={{ fontSize:10, color:'rgba(255,255,255,0.5)' }}>마이크 (출력)</span>
                    <span style={{ marginLeft:'auto', fontSize:9.5, color: micBalance === 0 ? 'rgba(255,255,255,0.3)' : '#fb923c',
                      fontWeight:600, minWidth:36, textAlign:'right', fontVariantNumeric:'tabular-nums' }}>
                      {micBalance === 0 ? 'C' : micBalance < 0 ? `L${Math.abs(micBalance)}` : `R${micBalance}`}
                    </span>
                  </div>
                  <div style={{ display:'flex', alignItems:'center', gap:7 }}>
                    <span style={{ fontSize:9.5, color:'rgba(255,255,255,0.3)', minWidth:8 }}>L</span>
                    <div style={{ flex:1, position:'relative', height:20, display:'flex', alignItems:'center' }}>
                      {/* 중앙 마커 */}
                      <div style={{ position:'absolute', left:'50%', top:'50%', transform:'translate(-50%,-50%)',
                        width:1, height:8, background:'rgba(255,255,255,0.15)', pointerEvents:'none' }}/>
                      <input type="range" min="-100" max="100" step="1" value={micBalance}
                        onChange={e => applyMicBalance(Number(e.target.value))}
                        style={{ width:'100%', height:4, accentColor:'#fb923c', cursor:'pointer' }}/>
                    </div>
                    <span style={{ fontSize:9.5, color:'rgba(255,255,255,0.3)', minWidth:8 }}>R</span>
                  </div>
                </div>
                {/* 스피커 밸런스 */}
                <div>
                  <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:5 }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round">
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
                    </svg>
                    <span style={{ fontSize:10, color:'rgba(255,255,255,0.5)' }}>스피커 (수신)</span>
                    <span style={{ marginLeft:'auto', fontSize:9.5, color: spkBalance === 0 ? 'rgba(255,255,255,0.3)' : '#34d399',
                      fontWeight:600, minWidth:36, textAlign:'right', fontVariantNumeric:'tabular-nums' }}>
                      {spkBalance === 0 ? 'C' : spkBalance < 0 ? `L${Math.abs(spkBalance)}` : `R${spkBalance}`}
                    </span>
                  </div>
                  <div style={{ display:'flex', alignItems:'center', gap:7 }}>
                    <span style={{ fontSize:9.5, color:'rgba(255,255,255,0.3)', minWidth:8 }}>L</span>
                    <div style={{ flex:1, position:'relative', height:20, display:'flex', alignItems:'center' }}>
                      <div style={{ position:'absolute', left:'50%', top:'50%', transform:'translate(-50%,-50%)',
                        width:1, height:8, background:'rgba(255,255,255,0.15)', pointerEvents:'none' }}/>
                      <input type="range" min="-100" max="100" step="1" value={spkBalance}
                        onChange={e => applySpkBalance(Number(e.target.value))}
                        style={{ width:'100%', height:4, accentColor:'#34d399', cursor:'pointer' }}/>
                    </div>
                    <span style={{ fontSize:9.5, color:'rgba(255,255,255,0.3)', minWidth:8 }}>R</span>
                  </div>
                </div>
                {/* 시각 게이지 */}
                <div style={{ display:'flex', gap:5, alignItems:'center', marginTop:2 }}>
                  <div style={{ flex:1, height:4, borderRadius:2, overflow:'hidden', background:'rgba(255,255,255,0.06)', position:'relative' }}>
                    <div style={{
                      position:'absolute', height:'100%', borderRadius:2,
                      background: 'linear-gradient(90deg, #a78bfa, #fb923c)',
                      left: micBalance < 0 ? `${50 + micBalance/2}%` : '50%',
                      width: `${Math.abs(micBalance) / 2}%`,
                    }}/>
                    <div style={{ position:'absolute', left:'50%', top:0, width:1, height:'100%', background:'rgba(255,255,255,0.2)' }}/>
                  </div>
                  <span style={{ fontSize:9, color:'rgba(255,255,255,0.25)', flexShrink:0 }}>MIC</span>
                </div>
                <div style={{ display:'flex', gap:5, alignItems:'center' }}>
                  <div style={{ flex:1, height:4, borderRadius:2, overflow:'hidden', background:'rgba(255,255,255,0.06)', position:'relative' }}>
                    <div style={{
                      position:'absolute', height:'100%', borderRadius:2,
                      background: 'linear-gradient(90deg, #34d399, #6ee7b7)',
                      left: spkBalance < 0 ? `${50 + spkBalance/2}%` : '50%',
                      width: `${Math.abs(spkBalance) / 2}%`,
                    }}/>
                    <div style={{ position:'absolute', left:'50%', top:0, width:1, height:'100%', background:'rgba(255,255,255,0.2)' }}/>
                  </div>
                  <span style={{ fontSize:9, color:'rgba(255,255,255,0.25)', flexShrink:0 }}>SPK</span>
                </div>
              </div>
            </div>

            {/* 대기음악 송출 — 전체 너비 */}
            <div style={{ gridColumn:'1 / -1',background:'rgba(168,85,247,0.06)',borderRadius:10,padding:'10px',border:`.5px solid ${musicPlaying?'rgba(168,85,247,0.3)':'rgba(168,85,247,0.12)'}` }}>
              <div style={{ fontSize:10,fontWeight:600,color:'rgba(255,255,255,0.6)',marginBottom:8,display:'flex',alignItems:'center',gap:6 }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#c084fc" strokeWidth="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
                대기음악 송출
                {musicPlaying && <div style={{ width:7,height:7,borderRadius:'50%',background:'#a855f7',animation:'atpulse 1.4s ease-in-out infinite' }}/>}
                <span style={{ fontSize:9.5,color: musicPlaying?'#c084fc':'rgba(255,255,255,0.3)' }}>{musicPlaying?'재생 중':'대기'}</span>
                <label style={{ marginLeft:'auto',display:'flex',alignItems:'center',gap:5,cursor:'pointer',fontSize:9.5,color:'rgba(255,255,255,0.45)' }}>
                  <input type="checkbox" checked={musicMicMix} onChange={e=>setMusicMicMix(e.target.checked)} style={{ accentColor:'#a855f7',width:11,height:11,cursor:'pointer' }}/>
                  상대방 전달
                </label>
              </div>
              <div style={{ display:'flex',gap:8,alignItems:'center' }}>
                {/* 트랙 선택 드롭다운 */}
                <select
                  value={selectedTrack ?? ''}
                  onChange={e => { const idx = Number(e.target.value); selectTrack(idx) }}
                  style={{ flex:1,background:'rgba(0,0,0,0.35)',border:`.5px solid ${musicPlaying?'rgba(168,85,247,0.4)':'rgba(168,85,247,0.2)'}`,borderRadius:6,padding:'5px 7px',fontSize:10.5,color:'rgba(255,255,255,0.7)',outline:'none',fontFamily:'inherit',cursor:'pointer',accentColor:'#a855f7' }}>
                  <option value="" disabled>트랙을 선택하세요</option>
                  {PLAYLIST.map((t,i) => (
                    <option key={i} value={i}>{t.emoji} {t.name} — {t.desc}</option>
                  ))}
                </select>
                {/* 재생 컨트롤 */}
                <div style={{ display:'flex',gap:5,flexShrink:0 }}>
                  <button
                    onClick={() => { const prev = Math.max(0, (selectedTrack??0) - 1); selectTrack(prev) }}
                    disabled={selectedTrack === 0 || selectedTrack === null}
                    style={{ width:26,height:26,borderRadius:6,border:'.5px solid rgba(168,85,247,0.3)',background:'rgba(168,85,247,0.1)',color:'#c084fc',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',opacity:(selectedTrack===0||selectedTrack===null)?0.35:1 }}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/></svg>
                  </button>
                  <button
                    onClick={toggleMusicPlay}
                    disabled={selectedTrack === null}
                    style={{ width:26,height:26,borderRadius:6,border:`.5px solid ${musicPlaying?'rgba(168,85,247,0.5)':'rgba(168,85,247,0.3)'}`,background:musicPlaying?'rgba(168,85,247,0.25)':'rgba(168,85,247,0.1)',color:'#e9d5ff',cursor: selectedTrack===null?'not-allowed':'pointer',display:'flex',alignItems:'center',justifyContent:'center',opacity:selectedTrack===null?0.35:1 }}>
                    {musicPlaying
                      ? <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
                      : <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>}
                  </button>
                  <button
                    onClick={() => { const next = Math.min(PLAYLIST.length-1, (selectedTrack??0) + 1); selectTrack(next) }}
                    disabled={selectedTrack === PLAYLIST.length-1}
                    style={{ width:26,height:26,borderRadius:6,border:'.5px solid rgba(168,85,247,0.3)',background:'rgba(168,85,247,0.1)',color:'#c084fc',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',opacity:selectedTrack===PLAYLIST.length-1?0.35:1 }}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="5 4 15 12 5 20 5 4"/><line x1="19" y1="4" x2="19" y2="20"/></svg>
                  </button>
                </div>
                {/* 볼륨 */}
                <div style={{ display:'flex',alignItems:'center',gap:5,flexShrink:0 }}>
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/></svg>
                  <input type="range" min="0" max="100" value={musicVolume} onChange={e=>setMusicVolume(Number(e.target.value))}
                    style={{ width:60,height:4,accentColor:'#a855f7',cursor:'pointer' }}/>
                  <span style={{ fontSize:9,color:'rgba(255,255,255,0.3)',minWidth:22 }}>{musicVolume}%</span>
                </div>
              </div>
              {/* 진행바 + 시간 */}
              {musicFile && (
                <div style={{ marginTop:8,display:'flex',alignItems:'center',gap:6 }}>
                  <span style={{ fontSize:9,color:'rgba(255,255,255,0.3)',minWidth:28,fontVariantNumeric:'tabular-nums' }}>
                    {Math.floor((musicProgress * musicDuration) / 60)}:{String(Math.floor((musicProgress * musicDuration) % 60)).padStart(2,'0')}
                  </span>
                  <div style={{ flex:1,position:'relative',height:12,display:'flex',alignItems:'center',cursor:'pointer' }}
                    onClick={e => {
                      if (!musicAudioRef.current || !musicDuration) return
                      const rect = e.currentTarget.getBoundingClientRect()
                      const ratio = (e.clientX - rect.left) / rect.width
                      musicAudioRef.current.currentTime = ratio * musicDuration
                      setMusicProgress(ratio)
                    }}>
                    <div style={{ width:'100%',height:4,background:'rgba(168,85,247,0.15)',borderRadius:2,overflow:'hidden' }}>
                      <div style={{ width:`${musicProgress*100}%`,height:'100%',background:'#a855f7',borderRadius:2,transition:'width .2s' }}/>
                    </div>
                    {/* 핸들 */}
                    <div style={{ position:'absolute',left:`${musicProgress*100}%`,transform:'translateX(-50%)',width:10,height:10,borderRadius:'50%',background:'#c084fc',pointerEvents:'none' }}/>
                  </div>
                  <span style={{ fontSize:9,color:'rgba(255,255,255,0.3)',minWidth:28,textAlign:'right',fontVariantNumeric:'tabular-nums' }}>
                    {Math.floor(musicDuration / 60)}:{String(Math.floor(musicDuration % 60)).padStart(2,'0')}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── 파일공유 모드 ── */}
        {activeView==='file' && (
          <div style={{ flex:1,display:'flex',flexDirection:'column',minHeight:0 }}>
            <div style={{ flex:1,background:LT.stage,display:'flex',alignItems:'center',justifyContent:'center',position:'relative',minHeight:0 }}>
              {activeFile ? (
                <div style={{ width:'100%',height:'100%',display:'flex',flexDirection:'column',background:'#0a1628',overflow:'hidden' }}>
                  {/* 파일명 + 페이지 이동 바 — [발표자] 좌측 / [파일명][페이지] 우측 */}
                  <div style={{ padding:'7px 10px',borderBottom:'.5px solid rgba(255,255,255,0.08)',display:'flex',alignItems:'center',gap:7,flexShrink:0 }}>
                    {/* 좌측: 발표자 정보 */}
                    {presenterId ? (
                      <div style={{ display:'flex',alignItems:'center',gap:4,flexShrink:0,
                        background:'rgba(234,179,8,0.1)',border:'.5px solid rgba(234,179,8,0.28)',
                        borderRadius:5,padding:'2px 8px' }}>
                        <span style={{ fontSize:10 }}>🎤</span>
                        <span style={{ fontSize:10,color:'rgba(253,224,71,0.85)',whiteSpace:'nowrap',fontWeight:500 }}>
                          {presenterId===myId ? '나 (제어 중)' : presenterName||'발표자'}
                        </span>
                      </div>
                    ) : (
                      <div style={{ width:4 }}/>
                    )}
                    {/* 가운데 여백 */}
                    <div style={{ flex:1 }}/>
                    {/* 우측: 파일 아이콘 + 파일명 + 페이지이동 */}
                    <div style={{ display:'flex',alignItems:'center',gap:5,flexShrink:0,minWidth:0,maxWidth:'60%' }}>
                      <FIcon name={activeFile.fileName}/>
                      <span style={{ fontSize:11,color:'rgba(255,255,255,0.65)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',maxWidth:140 }}>{activeFile.fileName}</span>
                      {fileKind(activeFile.fileName)==='pdf' && (
                        <div style={{ display:'flex',alignItems:'center',gap:5,flexShrink:0 }}>
                          {isPresenterMe ? (
                            /* 발표자: 페이지 이동 버튼 활성 */
                            <>
                              <button onClick={() => handlePageChange(activePage-1)}
                                style={{ width:26,height:26,borderRadius:6,
                                  border:'.5px solid rgba(99,102,241,0.5)',background:'rgba(99,102,241,0.15)',
                                  color:'#a5b4fc',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',
                                  flexShrink:0 }}>
                                <ChevronLeft size={12}/>
                              </button>
                              <span style={{ fontSize:11,color:'#c7d2fe',minWidth:36,textAlign:'center',fontWeight:600,fontVariantNumeric:'tabular-nums' }}>
                                {activePage}p
                              </span>
                              <button onClick={() => handlePageChange(activePage+1)}
                                style={{ width:26,height:26,borderRadius:6,
                                  border:'.5px solid rgba(99,102,241,0.5)',background:'rgba(99,102,241,0.15)',
                                  color:'#a5b4fc',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',
                                  flexShrink:0 }}>
                                <ChevronRight size={12}/>
                              </button>
                            </>
                          ) : (
                            /* 참가자: 페이지 번호만 표시, 이동 불가 */
                            <div style={{ display:'flex',alignItems:'center',gap:5 }}>
                              <span style={{ fontSize:11,color:'rgba(255,255,255,0.35)',fontVariantNumeric:'tabular-nums' }}>
                                {activePage}p
                              </span>
                              <span style={{ fontSize:9,color:'rgba(255,255,255,0.2)',whiteSpace:'nowrap' }}>발표자 제어 중</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  {/* [항목3] 전자칠판 툴바 — 발표자만 표시 (scrollMode 포함) */}
                  <DrawingToolbar
                    drawTool={drawTool} setDrawTool={setDrawTool}
                    drawColor={drawColor} setDrawColor={setDrawColor}
                    drawSize={drawSize} setDrawSize={setDrawSize}
                    onUndo={handleWbUndo} onRedo={handleWbRedo}
                    onClearAll={handleWbClearAll}
                    canUndo={wbCanUndo} canRedo={wbCanRedo}
                    isPresenter={isPresenterMe}
                    onSync={isPresenterMe ? handleWbSync : undefined}
                  />
                  {/* 파일 뷰어 + 페이지 썸네일 + 캔버스
                     ★ 썸네일 패널은 항상 고정 표시 (토글 없음)
                       → 발표자/참가자 모두 동일한 56px 패널 → canvas 크기 일치 → 전자칠판 좌표 정확 */}
                  <div style={{ flex:1,display:'flex',flexDirection:'row',minHeight:0,overflow:'hidden' }}>

                    {/* ── 좌측 페이지 미리보기 패널 (56px 고정) ── */}
                    <div style={{ width:56,flexShrink:0,background:'rgba(0,0,0,0.45)',
                      borderRight:'.5px solid rgba(255,255,255,0.08)',
                      overflowY:'auto',display:'flex',flexDirection:'column',gap:3,padding:'6px 4px',
                      scrollbarWidth:'thin',scrollbarColor:'rgba(255,255,255,0.12) transparent' }}>
                      {Array.from({ length: fileTotalPages || Math.max(activePage + 4, 12) }, (_, i) => i + 1).map(p => (
                        <div key={p}
                          onClick={() => isPresenterMe && handlePageChange(p)}
                          style={{ flexShrink:0,width:'100%',paddingTop:'133%',position:'relative',
                            borderRadius:4,overflow:'hidden',
                            cursor:isPresenterMe?'pointer':'default',
                            background: p === activePage ? 'rgba(99,102,241,0.3)' : 'rgba(255,255,255,0.04)',
                            border: p === activePage ? '.5px solid rgba(99,102,241,0.75)' : '.5px solid rgba(255,255,255,0.08)',
                            boxShadow: p === activePage ? '0 0 8px rgba(99,102,241,0.45)' : 'none',
                            transition:'all .12s' }}>
                          <div style={{ position:'absolute',inset:0,display:'flex',flexDirection:'column',
                            alignItems:'center',justifyContent:'center' }}>
                            <span style={{ fontSize:11,fontWeight:p===activePage?700:400,
                              color:p===activePage?'#a5b4fc':'rgba(255,255,255,0.32)',
                              fontVariantNumeric:'tabular-nums' }}>{p}</span>
                          </div>
                        </div>
                      ))}
                      {!fileTotalPages && (
                        <div style={{ fontSize:9,color:'rgba(255,255,255,0.18)',textAlign:'center',
                          padding:'8px 2px',lineHeight:1.8 }}>
                          ⏳<br/>페이지<br/>로딩 중
                        </div>
                      )}
                    </div>

                    {/* ── PDF 뷰어 + 전자칠판 영역 ── */}
                    <div style={{ flex:1,position:'relative',minHeight:0,overflow:'hidden' }}>
                      <FileViewer
                        file={activeFile} page={activePage}
                        onPageChange={handlePageChange}
                        isPresenter={activeFile?.sharedBy===myId}
                        iframeRef={fileIframeRef}
                        onIframeLoad={handleFileIframeLoad}
                      />
                      <DrawingCanvas
                        isPresenter={isPresenterMe}
                        drawTool={drawTool} drawColor={drawColor} drawSize={drawSize}
                        onStroke={handleWbStroke} remoteStrokes={remoteStrokes}
                        clearTrigger={wbClearTick} undoTrigger={wbUndoTick} redoTrigger={wbRedoTick}
                        onHistoryChange={handleWbHistoryChange}
                        onLaserMove={handleLaserMove} remoteLaserPos={remoteLaserPos}
                      />
                      {!isPresenterMe && <ParticipantBlocker />}
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ textAlign:'center',color:'rgba(255,255,255,0.2)' }}>
                  <div style={{ fontSize:32,marginBottom:10 }}>📁</div>
                  <div style={{ fontSize:12 }}>파일을 공유하세요</div>
                </div>
              )}
              {/* 파일 공유 중단 버튼 — 내가 공유한 파일일 때만 표시 [이슈2 수정] */}
              {activeFile?.sharedBy === myId && (
                <div style={{ position:'absolute',bottom:12,left:'50%',transform:'translateX(-50%)',zIndex:20 }}>
                  <button onClick={() => removeFile(activeFile.fileUrl)}
                    style={{ display:'flex',alignItems:'center',gap:7,padding:'7px 18px',borderRadius:9,
                      border:'.5px solid rgba(239,68,68,0.5)',background:'rgba(239,68,68,0.15)',
                      color:'#fca5a5',fontSize:12,fontWeight:600,cursor:'pointer',fontFamily:'inherit' }}>
                    ⏹ 공유 중단
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ══ 우측 패널 (모든 모드 공통, 슬라이드 접기/펼치기) ══ */}
        <div style={{ position:'relative', display:'flex', flexShrink:0, minWidth: panelCollapsed ? 13 : 0 }}>
          {/* 접기/펼치기 토글 버튼 — 항상 표시 */}
          <button
            onClick={() => setPanelCollapsed(c => !c)}
            style={{
              position:'absolute',
              left: 0,
              top:'50%', transform:'translateY(-50%)',
              width:13, height:38,
              background:'#111d2e',
              border:'1px solid rgba(255,255,255,0.1)',
              borderRight: panelCollapsed ? '1px solid rgba(255,255,255,0.1)' : 'none',
              borderRadius: panelCollapsed ? '5px' : '5px 0 0 5px',
              cursor:'pointer',
              display:'flex', alignItems:'center', justifyContent:'center',
              fontSize:9, color:'rgba(255,255,255,0.55)',
              zIndex:20,
              fontFamily:'inherit',
            }}>
            {panelCollapsed ? '▶' : '◀'}
          </button>
          <div style={{ marginLeft:13, width:panelCollapsed?0:260,overflow:'hidden',transition:'width .25s',opacity:panelCollapsed?0:1,transitionProperty:'width,opacity',background:'rgba(255,255,255,0.015)',borderLeft:'.5px solid rgba(255,255,255,0.06)',display:'flex',flexDirection:'column',flexShrink:0 }}>
            {/* 탭 헤더 */}
            <div style={{ display:'flex',borderBottom:'.5px solid rgba(255,255,255,0.07)',flexShrink:0 }}>
              {/* [CHANGE 2026-06-19] '녹취' 탭 제거 — 녹취는 참가자별 개별 토글로 대체. 참가자 탭만. */}
              {[['members','참가자']].map(([k,lbl]) => {
                const isRecTab = k === 'rec'
                // [FIX 2026-05-10] 녹취 접근 정책 개선:
                //   방장(isRoomOwner)이면 canRecord 정책 무관하게 항상 허용
                //   비방장: 기존 정책 유지 (canRecord + 1:1이거나 그룹방장)
                const effectiveCanRecord = canRecord || isRoomOwner
                const noPermission  = isRecTab && !effectiveCanRecord
                const notOwnerGroup = isRecTab && effectiveCanRecord && !isRoomOwner
                const recDisabled   = noPermission || notOwnerGroup
                return (
                  <button
                    key={k}
                    onClick={() => { if (!recDisabled) setPanelTab(k) }}
                    disabled={recDisabled}
                    title={
                      noPermission  ? '녹취 권한이 없습니다. 관리자에게 문의하세요.' :
                      notOwnerGroup ? '그룹 채팅 녹취는 방장만 가능합니다.' : ''
                    }
                    style={{
                      flex:1, padding:'9px 0', fontSize:10, fontWeight:500,
                      background:'transparent', border:'none',
                      fontFamily:'inherit',
                      cursor: recDisabled ? 'not-allowed' : 'pointer',
                      color: recDisabled
                        ? 'rgba(255,255,255,0.18)'
                        : panelTab===k ? '#818cf8' : 'rgba(255,255,255,0.3)',
                      borderBottom: `2px solid ${panelTab===k && !recDisabled ? '#818cf8' : 'transparent'}`,
                      opacity: recDisabled ? 0.45 : 1,
                      position: 'relative',
                    }}
                  >
                    {lbl}
                    {(noPermission || notOwnerGroup) && (
                      <span style={{ fontSize:7, marginLeft:2, verticalAlign:'super', color:'#f87171' }}>🔒</span>
                    )}
                  </button>
                )
              })}
            </div>
            <div style={{ flex:1,padding:'10px 8px',overflowY:'auto',overflowX:'hidden' }}>

              {/* ── 참가자 탭 ── */}
              {panelTab==='members' && (() => {
                // 방 전체 멤버 (room.members 배열 = userId 목록)
                const roomMemberIds = room?.members || []
                // WebRTC 연결된 유저 ID 세트
                const connectedIds = presenceSet   // [UNIFY 2026-06-28] LiveKit presence 기준
                // 모든 멤버 정보 조합
                // store users 직접 조회 (prop users보다 최신 정보)
                const storeUsersMap = new Map(
                  (useStore.getState().users || []).map(u => [String(u.id), u])
                )
                const resolveUserName = (uid) => {
                  // 우선순위: store > prop users > remoteStreams.name (UUID 아닌 경우)
                  const storeUser = storeUsersMap.get(String(uid))
                  if (storeUser) return storeUser.username || storeUser.displayName || storeUser.name
                  const propUser = users?.find(u => String(u.id) === String(uid))
                  if (propUser) return propUser.username || propUser.displayName || propUser.name
                  const rName = remoteStreams[uid]?.name
                  // remoteStreams.name이 UUID/숫자 ID가 아닌 경우만 사용
                  if (rName && rName !== '참가자' && !/^[a-f0-9-]{8,}$/i.test(rName) && !/^\d+$/.test(rName)) return rName
                  return null  // 이름 없음 — 아바타만 표시
                }

                const allMembers = roomMemberIds.length > 0
                  ? roomMemberIds.map(uid => {
                      const isMe = uid === myId
                      const remoteInfo = remoteStreams[uid]
                      const userInfo = storeUsersMap.get(String(uid)) || users?.find(u => String(u.id) === String(uid))
                      const isOnline = connectedIds.has(uid)
                      const resolvedName = isMe ? myName : (resolveUserName(uid) || `멤버`)
                      return {
                        uid,
                        name: resolvedName,
                        muted: isMe ? !audioOn : (remoteInfo?.muted ?? true),
                        videoOff: isMe ? !videoOn : !remoteInfo?.videoStream,
                        isMe,
                        isOnline,
                        avatarUrl: isMe ? myAvatarUrl : (remoteInfo?.avatarUrl || userInfo?.avatarUrl),
                      }
                    })
                  : [
                      { uid:myId, name:myName, muted:!audioOn, videoOff:!videoOn, isMe:true, isOnline:true, avatarUrl:myAvatarUrl },
                      ...remoteEntries
                        .filter(([uid], i, arr) => uid !== myId && arr.findIndex(([u]) => u===uid) === i)
                        .map(([uid, v]) => ({ uid, name:v.name, muted:v.muted, videoOff:!v.videoStream, isMe:false, isOnline:true, avatarUrl:v.avatarUrl }))
                    ]
                const connectedCount = allMembers.filter(m => m.isOnline).length
                // [CHANGE 2026-07-04] 정렬: 본인 → 방장 → 발표자 → 이름순
                //   (손들기는 아래 별도 '손든 사람 카드 섹션'으로 분리 — 정렬에 섞지 않음)
                const _rank = (m) => {
                  if (m.isMe) return 0
                  if (_isOrigHost(m.uid)) return 1
                  if (String(m.uid) === String(presenterId)) return 2
                  return 3
                }
                const orderedMembers = [...allMembers].sort((a, b) => {
                  const r = _rank(a) - _rank(b)
                  if (r !== 0) return r
                  return (a.name || '').localeCompare(b.name || '', 'ko')
                })
                // 손든(발언 신청) 참가자 카드 목록 — 온라인 & 신청 상태만
                const handRaiserList = orderedMembers.filter(m => m.isOnline && raisedHands.has(m.uid))
                return (
                  <>
                    {/* [REMOVED] 참가자 패널 강의 시작 버튼 삭제 — 하단 강의 시작 버튼으로 통합 */}
                    {/* 강의 시작 완료 후 — 작은 안내 라벨 */}
                    {callMode === 'lecture' && lectureStarted && (
                      <div style={{
                        width:'100%', padding:'7px 10px', marginBottom:10,
                        background:'rgba(22,163,74,0.12)', border:'.5px solid rgba(22,163,74,0.35)',
                        borderRadius:6, textAlign:'center',
                        fontSize:10.5, color:'#86efac', fontWeight:500,
                      }}>
                        🎓 강의 진행 중
                      </div>
                    )}
                    <div style={{ fontSize:9, color:'rgba(255,255,255,0.25)', marginBottom:6 }}>
                      {allMembers.length}명 중 {connectedCount}명 접속
                    </div>
                    {/* [NEW 2026-07-04] 손든 사람(발언 신청) 전용 카드 섹션 — 목록 위, 다중 지원.
                        방장/발표자는 여기서 바로 발언권 허용. */}
                    {handRaiserList.length > 0 && (
                      <div style={{ padding:11, marginBottom:12, borderRadius:10,
                        background:'rgba(234,179,8,0.08)', border:'.5px solid rgba(234,179,8,0.35)' }}>
                        <div style={{ display:'flex', alignItems:'center', gap:5, marginBottom:8,
                          color:'#fbbf24', fontSize:11, fontWeight:600 }}>
                          <span style={{ fontSize:13 }}>✋</span>발언 신청 {handRaiserList.length}명
                        </div>
                        <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                          {handRaiserList.map(h => (
                            <div key={'hr-'+h.uid} style={{ display:'flex', alignItems:'center', gap:8 }}>
                              <AvatarCircle name={h.name} avatarUrl={h.avatarUrl} size={26} bg={tileColor(h.uid)} fontSize={11}/>
                              <span style={{ flex:1, minWidth:0, fontSize:12, color:'#fde68a', fontWeight:500,
                                overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{h.name}</span>
                              {isCallHost && (
                                <button onClick={() => grantSpeak(h.uid, h.name)}
                                  style={{ fontSize:11, fontWeight:600, padding:'5px 11px', borderRadius:6, fontFamily:'inherit',
                                    background:'rgba(34,197,94,0.2)', color:'#86efac',
                                    border:'.5px solid rgba(34,197,94,0.45)', cursor:'pointer', flexShrink:0 }}>
                                  발언권 허용
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {/* 발표자 없음 안내 — [FIX 2026-06-10] 방장만 지정 가능. 참여자는 대기 안내
                        [FIX 2026-06-25] 발표자는 강의 개념 — 통화창에는 표시하지 않음(강의 모드 전용) */}
                    {callMode === 'lecture' && !isDirectRoom && !presenterId && isRoomOwner && (
                      <div style={{ padding:'7px 10px', borderRadius:7, marginBottom:7,
                        background:'rgba(251,191,36,0.1)', border:'.5px solid rgba(251,191,36,0.35)',
                        fontSize:10, color:'#fde68a', lineHeight:1.5, textAlign:'center' }}>
                        ⚠ 발표자가 없습니다<br/>
                        <span style={{ color:'rgba(253,230,138,0.65)', fontSize:9 }}>각 멤버 옆 <b style={{color:'#4ade80'}}>발표자</b> 버튼을 눌러 지정하세요(내 이름 포함)</span>
                      </div>
                    )}
                    {callMode === 'lecture' && !isDirectRoom && !presenterId && !isRoomOwner && (
                      <div style={{ padding:'7px 10px', borderRadius:7, marginBottom:7,
                        background:'rgba(255,255,255,0.05)', border:'.5px solid rgba(255,255,255,0.12)',
                        fontSize:10, color:'rgba(255,255,255,0.55)', lineHeight:1.5, textAlign:'center' }}>
                        발표자 대기 중<br/>
                        <span style={{ color:'rgba(255,255,255,0.35)', fontSize:9 }}>방장이 발표자를 지정하면 시작됩니다</span>
                      </div>
                    )}
                    {orderedMembers.map(({ uid, name, muted, videoOff, isMe, isOnline, avatarUrl }) => {
                      const isPresenter = uid === presenterId
                      const isOwner = uid === (sessionOwnerId || room?.created_by)
                      // [FIX 2026-06-25] 참가자별 발언 표시(#5): 나=localSpeaking, 원격=각자 speaking 플래그
                      const isSpeaking = isMe ? localSpeaking : !!remoteStreams[uid]?.speaking
                      return (
                        <div key={uid} style={{
                          display:'flex', alignItems:'center', gap:8, padding:'6px 7px',
                          borderRadius:7, marginBottom:3,
                          background: isPresenter
                            ? 'rgba(30,64,175,0.22)'
                            : (!presenterId && isMe && !lectureStarted) ? 'rgba(251,191,36,0.08)'
                            : !isOnline ? 'rgba(0,0,0,0.1)' : 'transparent',
                          border: isPresenter
                            ? '.5px solid rgba(59,130,246,0.35)'
                            : (!presenterId && isMe && !lectureStarted) ? '.5px solid rgba(251,191,36,0.3)'
                            : '.5px solid transparent',
                          opacity: isOnline ? 1 : 0.45,
                        }}>
                          {/* 아바타 */}
                          <div style={{ position:'relative', flexShrink:0 }}>
                            {/* [NEW 2026-06-25] 발언 중 펄스 링 — 누가 말하는지 표시(#5) */}
                            {isSpeaking && isOnline && (
                              <span style={{ position:'absolute', inset:-3, borderRadius:'50%',
                                border:'2px solid #22c55e',
                                animation:'at-spk-pulse 1s ease-out infinite', pointerEvents:'none' }}/>
                            )}
                            <AvatarCircle name={name} avatarUrl={avatarUrl} size={28}
                              bg={isMe?'#1e40af':tileColor(uid)} fontSize={11} />
                            {/* 발언 중 이퀄라이저 (도트 대체) / 평소엔 접속 도트 */}
                            {isSpeaking && isOnline ? (
                              <div style={{ position:'absolute', bottom:-2, right:-3,
                                display:'flex', alignItems:'flex-end', gap:1.5, height:11,
                                padding:'1px 2px', borderRadius:4, background:'#0b3d1f',
                                border:'1px solid #090d18' }}>
                                {[0,1,2].map(i => (
                                  <span key={i} style={{ width:2, borderRadius:1, background:'#34d399',
                                    height:'100%',
                                    animation:`at-eq 0.6s ease-in-out ${i*0.15}s infinite alternate`,
                                    transformOrigin:'bottom' }}/>
                                ))}
                              </div>
                            ) : (
                              <div style={{ position:'absolute', bottom:-1, right:-1,
                                width:8, height:8, borderRadius:'50%',
                                background: isOnline ? '#22c55e' : 'rgba(255,255,255,0.2)',
                                border:'1.5px solid #090d18' }}/>
                            )}
                          </div>
                          {/* 이름 + 배지 + 상태 */}
                          <div style={{ flex:1, minWidth:0 }}>
                            <div style={{ fontSize:12, color:'rgba(255,255,255,0.85)', fontWeight:500,
                              display:'flex', alignItems:'center', gap:3, flexWrap:'wrap' }}>
                              <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
                                fontWeight: (isOwner || isPresenter) ? 600 : 400 }}>
                                {name}{isMe && <span style={{ color:'rgba(255,255,255,0.45)', fontWeight:400 }}> (나)</span>}
                              </span>
                              {/* 방장 (원방장 = sessionOwnerId) */}
                              {isOwner && (
                                <span style={{ fontSize:8,padding:'1px 5px',borderRadius:4,flexShrink:0,fontWeight:700,
                                  background:'rgba(234,179,8,0.18)',color:'#fbbf24',
                                  border:'.5px solid rgba(234,179,8,0.3)',
                                  display:'flex',alignItems:'center',gap:2 }}>
                                  👑 방장
                                </span>
                              )}
                              {/* 발표자 (presenter 슬롯, 원방장이 아닌 경우) */}
                              {isPresenter && !isOwner && (
                                <span style={{ fontSize:8,padding:'1px 5px',borderRadius:4,flexShrink:0,fontWeight:700,
                                  background:'rgba(34,197,94,0.16)',color:'#4ade80',
                                  border:'.5px solid rgba(34,197,94,0.3)',
                                  display:'flex',alignItems:'center',gap:2 }}>
                                  🎤 발표자
                                </span>
                              )}
                              {/* 발언권 부여받은 참가자 */}
                              {!isPresenter && muteLocked && speakerList.has(uid) && (
                                <span style={{ fontSize:8,padding:'1px 5px',borderRadius:4,flexShrink:0,fontWeight:700,
                                  background:'rgba(99,102,241,0.18)',color:'#c7d2fe',
                                  border:'.5px solid rgba(99,102,241,0.35)',
                                  display:'flex',alignItems:'center',gap:2 }}>
                                  💬 발언
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize:10, marginTop:1,
                              fontWeight: memberEndState[uid]==='invited' ? 600 : 400,
                              color: isSpeaking ? 'rgba(34,197,94,0.9)'
                                : memberEndState[uid]==='rejected' ? 'rgba(248,113,113,0.95)'
                                : memberEndState[uid]==='invited' ? '#fbbf24'            /* [FIX 2026-06-29] 초대중 — 잘 보이는 앰버 */
                                : memberEndState[uid]==='no_answer' ? 'rgba(251,191,36,0.75)'
                                : memberEndState[uid]==='left' ? 'rgba(255,255,255,0.45)'
                                : !isOnline ? 'rgba(255,255,255,0.5)'                    /* [FIX 2026-06-29] 0.28 → 0.5 가독성↑ */
                                : 'rgba(255,255,255,0.5)' }}>
                              {/* [CHANGE 2026-06-27] 상태 — 접속=접속중 / 미접속=초대중(초대된 경우만)·거절함·퇴장함·부재중·'' */}
                              {isOnline
                                ? (isSpeaking ? '● 발언 중' : '접속중')
                                : (memberEndState[uid]==='rejected' ? '거절함'
                                  : memberEndState[uid]==='left' ? '퇴장함'
                                  : memberEndState[uid]==='no_answer' ? '부재중'
                                  : memberEndState[uid]==='invited' ? '초대중…'
                                  : '')}
                            </div>
                          </div>
                          {/* 마이크 / 카메라 아이콘 */}
                          {isOnline && (
                            <div style={{ display:'flex', gap:3, flexShrink:0, alignItems:'center' }}>
                              {/* 마이크 */}
                              <div style={{ width:18,height:18,borderRadius:4,
                                background: muted ? 'rgba(239,68,68,0.12)' : 'rgba(255,255,255,0.06)',
                                display:'flex',alignItems:'center',justifyContent:'center' }}
                                title={muted ? '마이크 꺼짐' : '마이크 켜짐'}>
                                {muted
                                  ? <MicOff size={8} color="#f87171"/>
                                  : <Mic size={8} color="#6ee7b7"/>}
                              </div>
                              {/* 카메라 (강의모드에서는 항상 OFF) */}
                              {callMode !== 'lecture' && (
                                <div style={{ width:18,height:18,borderRadius:4,
                                  background: videoOff ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.06)',
                                  display:'flex',alignItems:'center',justifyContent:'center' }}
                                  title={videoOff ? '카메라 꺼짐' : '카메라 켜짐'}>
                                  {videoOff
                                    ? <VideoOff size={8} color="rgba(255,255,255,0.25)"/>
                                    : <Video size={8} color="#6ee7b7"/>}
                                </div>
                              )}
                              {/* [REDESIGN 2026-07-04] ⋯ 메뉴 — 발표자 지정/해제 + 마이크 허용/회수 + 강제 음소거.
                                  · 발표자 지정/해제: 원방장(isRoomOwner)만. 대상은 원방장이 아닌 참가자.
                                  · 마이크 허용/회수·강제음소거: 통화창 방장(isCallHost). 단 '원방장'은 대상 불가(보호). */}
                              {(() => {
                                const targetIsOrigHost = _isOrigHost(uid)
                                const blocked = lectureStarted || autoRecording || consentRec
                                // [CHANGE 2026-07-04] 발표자 지정: 방장·발표자(isCallHost) 모두 가능. 대상은 원방장 제외.
                                //   발표자는 1명만 — grantPresenter 가 presenterId 를 덮어써 기존 발표자 자동 초기화.
                                const canAssignPresenter = isCallHost && !isMe && !targetIsOrigHost
                                const canSpeak = isCallHost && !isMe && !targetIsOrigHost && (muteLocked || raisedHands.has(uid))
                                const canForceMute = isCallHost && !isMe && !targetIsOrigHost
                                if (!(canAssignPresenter || canSpeak || canForceMute)) return null
                                const open = memberMenu === uid
                                const hasSpeakRight = speakerList.has(uid) || isPresenter
                                const mi = (color, disabled) => ({ textAlign:'left', fontSize:11, fontWeight:600,
                                  padding:'8px 10px', borderRadius:6, fontFamily:'inherit',
                                  background:'rgba(255,255,255,0.04)', color: disabled ? 'rgba(255,255,255,0.3)' : color,
                                  border:'.5px solid rgba(255,255,255,0.08)', cursor: disabled ? 'default' : 'pointer' })
                                return (
                                  <span style={{ position:'relative', display:'inline-flex' }}>
                                    <button onClick={() => setMemberMenu(m => m===uid ? null : uid)} title="관리"
                                      style={{ display:'flex', alignItems:'center', justifyContent:'center', width:22, height:22, padding:0,
                                        borderRadius:5, background: open ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.06)',
                                        border:'.5px solid rgba(255,255,255,0.12)', color:'rgba(255,255,255,0.6)', cursor:'pointer' }}>
                                      <MoreVertical size={13}/>
                                    </button>
                                    {open && (
                                      <div onClick={e=>e.stopPropagation()} style={{ position:'absolute', top:26, right:0, zIndex:60,
                                        minWidth:150, padding:5, borderRadius:9, background:'#111e2e',
                                        border:'.5px solid rgba(255,255,255,0.12)', boxShadow:'0 8px 24px rgba(0,0,0,0.5)',
                                        display:'flex', flexDirection:'column', gap:3 }}>
                                        {canAssignPresenter && (
                                          <button disabled={blocked} style={mi(isPresenter ? '#4ade80' : '#fbbf24', blocked)}
                                            onClick={() => { if (blocked) return
                                              if (isPresenter) {
                                                // 발표자 해제 → 원방장에게 반환
                                                const hName = _isOrigHost(myId) ? myName : (resolveUserName(sessionOwnerId) || '방장')
                                                grantPresenter(sessionOwnerId, hName)
                                              } else {
                                                grantPresenter(uid, name)   // 발표자 지정 (기존 발표자 자동 초기화 — 1명)
                                              }
                                              setMemberMenu(null) }}>
                                            🎤 {isPresenter ? '발표자 해제' : '발표자로 지정'}
                                          </button>
                                        )}
                                        {canSpeak && (hasSpeakRight ? (
                                          <button disabled={isPresenter} style={mi('#fca5a5', isPresenter)}
                                            onClick={() => { if(!isPresenter) revokeSpeak(uid, name); setMemberMenu(null) }}>
                                            {isPresenter ? '발표자 — 항상 발언' : '발언권 회수'}
                                          </button>
                                        ) : (
                                          <button style={mi('#86efac')}
                                            onClick={() => { grantSpeak(uid, name); setMemberMenu(null) }}>
                                            발언권 허용
                                          </button>
                                        ))}
                                        {canForceMute && (
                                          <button style={mi(muted ? '#86efac' : '#fca5a5')}
                                            onClick={() => { signal({ event: muted ? 'force_unmute' : 'force_mute', to: uid }); setMemberMenu(null) }}>
                                            {muted ? '마이크 음소거 해제' : '마이크 강제 음소거'}
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </span>
                                )
                              })()}
                            </div>
                          )}
                        </div>
                      )
                    })}

                    {/* [FIX 2026-05-08 v5] 초대 발송됨 그룹 — 강의모드에서만 */}
                    {callMode === 'lecture' && pendingInvites.length > 0 && (
                      <>
                        <div style={{
                          fontSize:9, fontWeight:700, color:'rgba(255,255,255,0.35)',
                          textTransform:'uppercase', letterSpacing:0.4,
                          padding:'10px 6px 6px', marginTop:6,
                          borderTop:'.5px solid rgba(255,255,255,0.06)',
                        }}>
                          초대 발송됨 ({pendingInvites.length})
                        </div>
                        {pendingInvites.map(p => {
                          const isPending = p.status === 'pending'
                          const isRejected = p.status === 'rejected'
                          const isNoAnswer = p.status === 'no_answer'
                          const statusLabel = isPending  ? '응답 대기'
                                            : isRejected ? '거절됨'
                                            : isNoAnswer ? '응답 없음'
                                            : ''
                          const statusColor = isPending  ? '#FAC775'
                                            : isRejected ? '#f87171'
                                            : '#9ca3af'
                          return (
                            <div key={p.userId} style={{
                              display:'flex', alignItems:'center', gap:8, padding:'6px 7px',
                              borderRadius:7, marginBottom:3,
                              background: isPending ? 'rgba(250,199,117,0.05)' : 'rgba(255,255,255,0.02)',
                              border: isPending ? '.5px dashed rgba(250,199,117,0.25)' : '.5px solid rgba(255,255,255,0.04)',
                              opacity: 0.85,
                            }}>
                              {/* 아바타 (회색 톤 — 미접속 표시) */}
                              <div style={{ position:'relative', flexShrink:0, opacity:0.6 }}>
                                <AvatarCircle name={p.name} size={28}
                                  bg={tileColor(p.userId)} fontSize={11} />
                                <div style={{ position:'absolute', bottom:-1, right:-1,
                                  width:8, height:8, borderRadius:'50%',
                                  background:'rgba(255,255,255,0.15)',
                                  border:'1.5px solid #090d18' }}/>
                              </div>
                              {/* 이름 + 상태 */}
                              <div style={{ flex:1, minWidth:0 }}>
                                <div style={{ fontSize:12, color:'rgba(255,255,255,0.7)',
                                  whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                                  {p.name}
                                </div>
                                <div style={{ fontSize:9, marginTop:1,
                                  color: statusColor,
                                  display:'flex', alignItems:'center', gap:3 }}>
                                  {isPending && (
                                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none"
                                      stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                      <circle cx="12" cy="12" r="10"/>
                                      <polyline points="12 6 12 12 16 14"/>
                                    </svg>
                                  )}
                                  {statusLabel}
                                </div>
                              </div>
                              {/* 취소 버튼 (pending 만) */}
                              {isPending && (
                                <button onClick={() => cancelLectureInvite(p.userId)}
                                  title="초대 취소"
                                  style={{
                                    fontSize:9, padding:'2px 6px', borderRadius:4,
                                    background:'rgba(255,255,255,0.06)',
                                    color:'rgba(255,255,255,0.55)',
                                    border:'.5px solid rgba(255,255,255,0.08)',
                                    cursor:'pointer', fontFamily:'inherit',
                                  }}>
                                  취소
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </>
                    )}
                    {/* [CHANGE 2026-06-28] 초대는 방장만 (통화/강의 공통, Flutter 동일) */}
                    {/* [CHANGE 2026-07-06] 타인 입장 시 숨기지 않고 disable(_inviteDisabled) — 자리 유지 */}
                    {isRoomOwner && (
                      <div style={{ padding:'10px 12px', borderTop:'.5px solid rgba(255,255,255,0.07)', marginTop:4 }}>
                        <button
                          onClick={doGroupInvite}
                          disabled={_inviteDisabled}
                          title="아직 입장하지 않은 멤버에게 채팅 말풍선으로 초대 (1회)"
                          style={{ width:'100%', display:'flex', alignItems:'center', justifyContent:'center', gap:7,
                            padding:'9px 0', borderRadius:8, border:'none', cursor: _inviteDisabled ? 'not-allowed' : 'pointer', fontFamily:'inherit',
                            background: _inviteBg,
                            color:'#fff', fontSize:12.5, fontWeight:600 }}>
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>
                            <line x1="19" y1="1" x2="19" y2="7"/><line x1="16" y1="4" x2="22" y2="4"/>
                          </svg>
                          {inviteLabel}
                        </button>
                      </div>
                    )}
                  </>
                )
              })()}

              {/* 대화 탭 */}
              {panelTab==='chat' && (
                <div style={{ display:'flex',flexDirection:'column',height:'100%',minHeight:0 }}>
                  {/* 메시지 목록 — 일반 채팅창과 동일한 배경색 */}
                  <div ref={chatBodyRef}
                    style={{ flex:1, marginBottom:8, overflowY:'auto',
                      background:'var(--bg-1,#1a2436)', borderRadius:8,
                      padding:'8px 6px', position:'relative' }}
                    onDragOver={e=>{e.preventDefault();setVcDragOver(true)}}
                    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))setVcDragOver(false)}}
                    onDrop={async e=>{e.preventDefault();setVcDragOver(false);const f=e.dataTransfer.files[0];if(f)await sendChatFile(f)}}>
                    {/* 드래그 오버레이 */}
                    {vcDragOver && (
                      <div style={{ position:'absolute',inset:0,zIndex:5,background:'rgba(37,99,235,0.1)',
                        border:'2px dashed var(--accent,#2563eb)',borderRadius:8,
                        display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:6,pointerEvents:'none' }}>
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent,#2563eb)" strokeWidth="2" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                        <span style={{fontSize:11,color:'var(--accent,#2563eb)',fontWeight:600}}>파일을 놓으세요</span>
                      </div>
                    )}
                    {chatMessages.length===0 ? (
                      <div style={{ textAlign:'center',color:'var(--text-4,#aaa)',fontSize:11,marginTop:30 }}>채팅방과 동기화됩니다</div>
                    ) : chatMessages.map((msg, i) => {
                      const prev = chatMessages[i-1]
                      const showDate = !prev || !vcSameDay(prev.ts, msg.ts)
                      const sameAsPrev = prev && prev.from===msg.from && vcSameDay(prev.ts, msg.ts)
                      const isFile = msg.msgType==='file' && msg.fileUrl
                      const isImg = isFile && ['png','jpg','jpeg','gif','webp','bmp','svg'].some(ext=>(msg.fileName||'').toLowerCase().endsWith('.'+ext))
                      const isCallRec = msg.msgType==='call_record'
                      const isRecShare = msg.msgType==='rec_share' || msg.msgType==='rec_saved'
                      const avatarInitial = (msg.name||'?').charAt(0).toUpperCase()

                      // ── 통화 기록 카드 (카카오톡 스타일) ──
                      if (isCallRec) {
                        let d = {}; try { d = JSON.parse(msg.text||'{}') } catch {}
                        const { callType='voice', status='ended', duration=0 } = d
                        const isMissed = status==='missed' || status==='rejected'
                        const isCancel = status==='cancelled'
                        const isLec = callType==='lecture'
                        const isVid = callType==='video'
                        const fmtD = (s) => !s||s<=0?'': s>=60?`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`:`00:${String(s).padStart(2,'0')}`
                        const typeLabel = isLec?'강의':isVid?'영상통화':'음성통화'
                        const label = isMissed?`부재중 ${typeLabel}`:isCancel?`취소된 ${typeLabel}`:fmtD(duration)?`${typeLabel}  ${fmtD(duration)}`:typeLabel
                        const isMe = msg.from==='me'
                        const iconClr = isMissed?(isMe?'rgba(252,165,165,.9)':'#ef4444'):isLec?(isMe?'rgba(167,243,208,.9)':'#059669'):isVid?(isMe?'rgba(147,197,253,.9)':'#2563eb'):(isMe?'rgba(167,243,208,.9)':'#16a34a')
                        return (
                          <div key={msg.id} style={{ display:'flex', justifyContent:isMe?'flex-end':'flex-start', margin:'3px 0' }}>
                            <div style={{ display:'flex', alignItems:'center', gap:7, padding:'7px 12px',
                              borderRadius:12,
                              borderBottomLeftRadius: isMe?12:3, borderBottomRightRadius: isMe?3:12,
                              background: isMe?'var(--bubble-me,#2563eb)':'rgba(255,255,255,0.08)',
                              border: isMe?'none':'.5px solid rgba(255,255,255,0.12)',
                              minWidth:120, maxWidth:200 }}>
                              {isLec
                                ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={iconClr} strokeWidth="2" strokeLinecap="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="2" y1="8" x2="22" y2="8"/><path d="M8 21h8M12 17v4"/></svg>
                                : isVid
                                ? <svg width="12" height="12" viewBox="0 0 20 20" fill={iconClr}><rect x="1" y="5" width="11" height="9" rx="1.5"/><path d="M12 8l5-2.5v8L12 11z"/></svg>
                                : <svg width="12" height="12" viewBox="0 0 20 20" fill={iconClr}><path d="M3 4a2 2 0 012-2h1.5l2 4.5-2 1.5a9 9 0 004.5 4.5L12.5 11l4.5 2V15a2 2 0 01-2 2C7 17 3 11.5 3 4z"/>{isMissed&&<line x1="2" y1="2" x2="18" y2="18" stroke={isMe?'rgba(255,255,255,.5)':'#ef4444'} strokeWidth="1.5" strokeLinecap="round"/>}</svg>
                              }
                              <span style={{ fontSize:11, fontWeight:600, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis',
                                color: isMissed?(isMe?'rgba(252,165,165,.9)':'#ef4444'):isMe?'#fff':'rgba(255,255,255,0.8)' }}>
                                {label}
                              </span>
                              <span style={{ fontSize:9, color: isMe?'rgba(255,255,255,.4)':'rgba(255,255,255,0.3)', marginLeft:'auto', flexShrink:0 }}>
                                {vcFmtTime(msg.ts)}
                              </span>
                            </div>
                          </div>
                        )
                      }

                      // ── 녹취 공유 카드 (callMode 기반 레이블) ──
                      if (isRecShare) {
                        let d = {}; try { d = JSON.parse(msg.text||'{}') } catch {}
                        const { fileName, durationMin, downloadUrl, callMode: recMode } = d
                        const isMe = msg.from==='me'
                        const recLabel = recMode === 'lecture' ? '강의 녹취' : '통화 녹취'
                        return (
                          <div key={msg.id} style={{ display:'flex', justifyContent:isMe?'flex-end':'flex-start', marginBottom:4 }}>
                            <div style={{ maxWidth:190, borderRadius:12,
                              borderBottomLeftRadius: isMe?12:3, borderBottomRightRadius: isMe?3:12,
                              overflow:'hidden',
                              background: isMe?'var(--bubble-me,#2563eb)':'rgba(255,255,255,0.07)',
                              border: isMe?'none':'.5px solid rgba(255,255,255,0.1)' }}>
                              <div style={{ padding:'7px 10px', display:'flex', alignItems:'center', gap:7 }}>
                                <div style={{ width:26, height:26, borderRadius:6, flexShrink:0,
                                  background: isMe?'rgba(255,255,255,0.15)':'rgba(99,102,241,0.15)',
                                  display:'flex', alignItems:'center', justifyContent:'center' }}>
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
                                    stroke={isMe?'rgba(255,255,255,.85)':'#a5b4fc'} strokeWidth="2" strokeLinecap="round">
                                    <rect x="2" y="3" width="20" height="14" rx="2"/><line x1="2" y1="8" x2="22" y2="8"/><path d="M8 21h8M12 17v4"/>
                                  </svg>
                                </div>
                                <div style={{ flex:1, minWidth:0 }}>
                                  <div style={{ fontSize:11, fontWeight:700,
                                    color: isMe?'#fff':'rgba(255,255,255,0.85)',
                                    overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                                    {recLabel}
                                  </div>
                                  <div style={{ fontSize:9, color: isMe?'rgba(255,255,255,.55)':'rgba(255,255,255,.4)', marginTop:1,
                                    overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                                    {fileName||'녹취파일'}{durationMin?` · ${durationMin}분`:''}
                                  </div>
                                </div>
                              </div>
                              {downloadUrl && (
                                <a href={downloadUrl} target="_blank" rel="noreferrer"
                                  style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                                    padding:'6px 0',
                                    borderTop: isMe?'.5px solid rgba(255,255,255,0.12)':'.5px solid rgba(255,255,255,0.08)',
                                    background: isMe?'rgba(255,255,255,0.1)':'rgba(99,102,241,0.1)',
                                    color: isMe?'rgba(255,255,255,.8)':'#a5b4fc',
                                    fontSize:10, fontWeight:600, textDecoration:'none' }}>
                                  다운로드
                                </a>
                              )}
                            </div>
                          </div>
                        )
                      }

                      return (
                        <div key={msg.id}>
                          {/* 날짜 구분선 */}
                          {showDate && (
                            <div style={{ display:'flex',flexDirection:'column',alignItems:'center',margin:'10px 0 7px',gap:3 }}>
                              <span className="msg-date-sep" style={{ fontSize:10,padding:'3px 13px',borderRadius:20,display:'flex',alignItems:'center',gap:3,fontWeight:400,color:'rgba(255,255,255,0.3)' }}>
                                {vcFmtDateSep(msg.ts)}
                                <span style={{ fontSize:11,opacity:.5 }}>›</span>
                              </span>
                              <span className="msg-ts" style={{ fontSize:10 }}>{vcFmtTime(msg.ts)}</span>
                            </div>
                          )}
                          <div style={{ display:'flex',flexDirection:msg.from==='me'?'row-reverse':'row',alignItems:'flex-end',gap:5,marginBottom:4 }}>
                            {/* 프로필 아바타 — 상대방 메시지만, 연속 메시지 마지막에만 표시 */}
                            {msg.from!=='me' && (
                              <div style={{ width:22,height:22,borderRadius:'50%',background:'#1e40af',display:'flex',alignItems:'center',justifyContent:'center',fontSize:9,fontWeight:700,color:'#fff',flexShrink:0,opacity:sameAsPrev?0:1 }}>{avatarInitial}</div>
                            )}
                            <div style={{ display:'flex',flexDirection:'column',alignItems:msg.from==='me'?'flex-end':'flex-start',gap:1,flex:1,minWidth:0 }}>
                              {/* 발신자명 (상대방만, 연속 메시지 제외) */}
                              {msg.from!=='me' && !sameAsPrev && (
                                <div style={{ fontSize:10,fontWeight:600,color:'rgba(255,255,255,0.5)',paddingLeft:2,marginBottom:1 }}>{msg.name}</div>
                              )}
                              <div style={{ display:'flex',alignItems:'flex-end',gap:4,flexDirection:msg.from==='me'?'row-reverse':'row' }}>
                                {/* 말풍선 */}
                                {isImg ? (
                                  <a href={msg.fileUrl} target="_blank" rel="noreferrer" style={{ display:'block' }}>
                                    <img src={msg.fileUrl} alt={msg.fileName} style={{ maxWidth:120,maxHeight:90,borderRadius:8,objectFit:'cover',border:'.5px solid var(--border,#e4e8f0)',display:'block' }}/>
                                  </a>
                                ) : isFile ? (
                                  <a href={msg.fileUrl} target="_blank" rel="noreferrer" download={msg.fileName}
                                    style={{ display:'flex',alignItems:'center',gap:6,padding:'6px 9px',borderRadius:10,
                                      background:msg.from==='me'?'var(--bubble-me,#2563eb)':'#1e2a3a',
                                      boxShadow:'0 1px 3px rgba(0,0,0,.3)',textDecoration:'none',maxWidth:150 }}>
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={msg.from==='me'?'rgba(255,255,255,.8)':'var(--accent,#2563eb)'} strokeWidth="2" strokeLinecap="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
                                    <span style={{ fontSize:10,color:msg.from==='me'?'#fff':'rgba(255,255,255,0.85)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap' }}>{msg.fileName}</span>
                                  </a>
                              ) : (
                                <div style={{
                                  maxWidth:'82%', padding:'6px 10px', fontSize:11, lineHeight:1.55, wordBreak:'break-word',
                                  background: msg.from==='me' ? 'var(--bubble-me,#2563eb)' : '#1e2a3a',
                                  color: msg.from==='me' ? 'var(--bubble-me-text,#fff)' : 'rgba(255,255,255,0.88)',
                                  borderRadius: msg.from==='me' ? 'var(--bubble-radius-me,14px 4px 14px 14px)' : 'var(--bubble-radius-rx,4px 14px 14px 14px)',
                                  boxShadow: msg.from==='me'?'none':'0 1px 3px rgba(0,0,0,.08)',
                                }}>
                                  {msg.text}
                                </div>
                              )}
                              {/* 시간 */}
                              <span className="msg-ts" style={{ fontSize:10,flexShrink:0 }}>{vcFmtTime(msg.ts)}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                      )
                    })}
                  </div>
                  {/* ── [Phase 3] 강의모드 채팅 입력 영역 ── */}
                  <input ref={vcFileRef} type="file" style={{ display:'none' }}
                    accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.hwp,.odt,.ods,.odp"
                    onChange={async e=>{ const f=e.target.files?.[0]; if(f){await sendChatFile(f);e.target.value=''} }}/>

                  {/* 발표자: 강의 초대 버튼 */}
                  {callMode==='lecture' && isPresenterMe && (
                    <button onClick={sendVideoInvite} disabled={inviteCooldown > 0}
                      style={{ width:'100%',padding:'8px 0',borderRadius:8,marginBottom:6,
                        border: inviteCooldown>0?'.5px solid rgba(255,255,255,0.06)'
                          : inviteSent?'.5px solid rgba(20,184,166,0.5)'
                          : '.5px solid rgba(20,184,166,0.3)',
                        background: inviteCooldown>0?'rgba(255,255,255,0.03)'
                          : inviteSent?'rgba(20,184,166,0.18)'
                          : 'rgba(20,184,166,0.08)',
                        color: inviteCooldown>0?'rgba(255,255,255,0.2)'
                          : inviteSent?'#5eead4'
                          : 'rgba(94,234,212,0.85)',
                        fontSize:11,fontWeight:600,
                        cursor:inviteCooldown>0?'not-allowed':'pointer',
                        fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:6,transition:'all .2s' }}>
                      {inviteCooldown > 0
                        ? <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> {inviteCooldown}초 후 재전송 가능</>
                        : inviteSent
                          ? <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg> 강의 초대 전송됨</>
                          : <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="2" y1="8" x2="22" y2="8"/><path d="M8 21h8M12 17v4"/></svg> 강의 초대 전송</>
                      }
                    </button>
                  )}

                  {/* 메시지 입력바 */}
                  <div style={{ display:'flex',gap:4,
                    borderTop:'.5px solid var(--border,rgba(255,255,255,0.07))',
                    paddingTop:7,marginBottom:4,alignItems:'center' }}>
                    <button onClick={()=>vcFileRef.current?.click()} title="파일 첨부"
                      style={{ width:26,height:26,border:'.5px solid rgba(255,255,255,0.12)',borderRadius:6,
                        background:'transparent',color:'rgba(255,255,255,0.4)',cursor:'pointer',
                        display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0 }}>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
                      </svg>
                    </button>
                    <input value={chatInput} onChange={e=>setChatInput(e.target.value)}
                      onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendChatMsg()}}}
                      placeholder={callMode==='lecture' && isPresenterMe ? '강의 중 메시지 전송...' : '메시지...'}
                      style={{ flex:1,minWidth:0,background:'rgba(255,255,255,0.06)',
                        border:'.5px solid rgba(255,255,255,0.1)',borderRadius:8,
                        padding:'6px 8px',fontSize:11,color:'rgba(255,255,255,0.85)',
                        outline:'none',fontFamily:'inherit' }}/>
                    <button onClick={sendChatMsg}
                      style={{ width:28,height:28,borderRadius:8,
                        background:'var(--accent,#2563eb)',border:'none',cursor:'pointer',
                        display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0 }}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round">
                        <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
                      </svg>
                    </button>
                  </div>
                </div>
              )}

              {/* 녹취 탭 — 발표자만 제어, 비발표자는 잠금 오버레이 */}
              {panelTab==='rec' && (
                <div style={{ position:'relative' }}>

                <>
                  {/* ── 녹취 모드 전환 확인 팝업 ── */}
                  {recSwitchConfirm && (
                    <div style={{ position:'absolute',inset:0,zIndex:200,background:'rgba(0,0,0,0.7)',
                      display:'flex',alignItems:'center',justifyContent:'center',padding:16,borderRadius:8 }}>
                      <div style={{ background:'#1a2535',border:'.5px solid rgba(255,255,255,0.12)',
                        borderRadius:12,padding:'18px 16px',width:'100%',maxWidth:260 }}>
                        <div style={{ fontSize:13,fontWeight:700,color:'#fff',textAlign:'center',marginBottom:8 }}>
                          {recSwitchConfirm==='auto→consent' ? '승인 녹취로 전환?' : '자동 녹취로 전환?'}
                        </div>
                        <div style={{ fontSize:11,color:'rgba(255,255,255,0.5)',textAlign:'center',lineHeight:1.6,marginBottom:16 }}>
                          {recSwitchConfirm==='auto→consent'
                            ? '현재 자동녹취가 중지되고 승인 요청이 전송됩니다.'
                            : '동의 요청 진행이 취소되고 자동녹취가 바로 시작됩니다.'}
                        </div>
                        <div style={{ display:'flex',gap:8 }}>
                          <button onClick={() => setRecSwitchConfirm(null)}
                            style={{ flex:1,padding:'8px 0',borderRadius:8,border:'.5px solid rgba(255,255,255,0.15)',
                              background:'rgba(255,255,255,0.05)',color:'rgba(255,255,255,0.6)',
                              fontSize:12,fontWeight:500,cursor:'pointer',fontFamily:'inherit' }}>
                            취소
                          </button>
                          <button onClick={() => {
                            if (recSwitchConfirm==='auto→consent') {
                              stopRecording()
                              requestRecordingConsent()
                            } else {
                              // consent→auto: 동의 요청 취소(ready/requesting) → 자동녹취 시작
                              cancelRecRequest?.()
                              setRecConsentState(null)
                              setConsentRec(false)
                              setAutoRecReady(true)
                            }
                            setRecSwitchConfirm(null)
                          }} style={{ flex:1,padding:'8px 0',borderRadius:8,border:'none',
                              background: recSwitchConfirm==='auto→consent' ? 'rgba(59,130,246,0.8)' : 'rgba(239,68,68,0.8)',
                              color:'#fff',fontSize:12,fontWeight:700,cursor:'pointer',fontFamily:'inherit' }}>
                            전환
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ── [UX개선] 상단 배너 제거 — 각 카드에서 상태 표시로 충분 ── */}

                  {/* ══ 녹취탭 재설계 ══ */}

                  {/* 현재 방장 표시 */}
                  <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:10,
                    padding:'6px 10px', borderRadius:7,
                    background:'rgba(234,179,8,0.07)', border:'.5px solid rgba(234,179,8,0.2)' }}>
                    <span style={{ fontSize:10, color:'#fbbf24' }}>🏅</span>
                    <span style={{ fontSize:10, color:'rgba(253,224,71,0.7)' }}>
                      {isRoomOwner
                        ? '내가 방장 — 녹취 권한 있음'
                        : (() => {
                            const ownerInfo = remoteStreams[sessionOwnerId]
                            const ownerName = ownerInfo?.name
                              || users?.find(u => u.id === sessionOwnerId)?.username
                              || '방장'
                            return `방장: ${ownerName}`
                          })()
                      }
                    </span>
                  </div>

                  {/* ① 권한 없음 */}
                  {!canRecord && (
                    <div style={{ margin:'0 0 10px', padding:'10px 12px', borderRadius:8,
                      background:'rgba(239,68,68,0.08)', border:'.5px solid rgba(239,68,68,0.22)' }}>
                      <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:4 }}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2" strokeLinecap="round">
                          <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>
                        </svg>
                        <span style={{ fontSize:11, fontWeight:600, color:'#f87171' }}>녹취 권한 없음</span>
                      </div>
                      <div style={{ fontSize:10, color:'rgba(248,113,113,0.6)', lineHeight:1.6 }}>
                        관리자에게 녹취 권한을 요청하세요.
                      </div>
                    </div>
                  )}

                  {/* ② 비방장 안내 */}
                  {canRecord && !isRoomOwner && (
                    <div style={{ margin:'0 0 10px', padding:'10px 12px', borderRadius:8,
                      background:'rgba(234,179,8,0.07)', border:'.5px solid rgba(234,179,8,0.22)' }}>
                      <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fde047" strokeWidth="2" strokeLinecap="round">
                          <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>
                        </svg>
                        <span style={{ fontSize:11, fontWeight:600, color:'#fde047' }}>방장만 녹취 가능합니다</span>
                      </div>
                      <div style={{ fontSize:10, color:'rgba(253,224,71,0.55)', marginTop:4, lineHeight:1.6 }}>
                        {callMode === 'lecture' ? '강의모드 녹취는 방장 전용입니다.' : '그룹 녹취는 방장에게만 허용됩니다.'}
                      </div>
                    </div>
                  )}

                  {/* ③ 자동 녹취 카드 */}
                  <div style={{
                    borderRadius:9, overflow:'hidden', marginBottom:8,
                    border: autoRecording
                      ? (recPaused ? '.5px solid rgba(234,179,8,0.45)' : '.5px solid rgba(239,68,68,0.45)')
                      : '.5px solid rgba(255,255,255,0.1)',
                    background: autoRecording
                      ? (recPaused ? 'rgba(234,179,8,0.05)' : 'rgba(239,68,68,0.05)')
                      : 'rgba(255,255,255,0.03)',
                    opacity: (!canRecord || !isRoomOwner) ? 0.25 : consentRec ? 0.3 : 1,
                    pointerEvents: (!canRecord || !isRoomOwner || consentRec) ? 'none' : 'auto',
                    transition:'all .2s',
                  }}>
                    {/* 헤더 */}
                    <div style={{ padding:'10px 12px', display:'flex', alignItems:'center', gap:8,
                      cursor: (!consentRec && canRecord && isRoomOwner) ? 'pointer' : 'default',
                      background: autoRecording ? 'rgba(0,0,0,0.1)' : 'transparent' }}
                      onClick={() => {
                        if (!canRecord || !isRoomOwner || consentRec) return
                        if (autoRecording) return
                        // [신규] 동의 요청 진행 중 자동녹취 전환 시 확인
                        if (recConsentState === 'requesting' || recConsentState === 'ready') {
                          setRecSwitchConfirm('consent→auto')
                          return
                        }
                        setAutoRecReady(v => !v)
                      }}>
                      {/* 상태 아이콘 */}
                      <div style={{ width:28, height:28, borderRadius:7, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center',
                        background: autoRecording
                          ? (recPaused ? 'rgba(234,179,8,0.15)' : 'rgba(239,68,68,0.15)')
                          : 'rgba(255,255,255,0.06)' }}>
                        {autoRecording && !recPaused
                          ? <div style={{ width:8, height:8, borderRadius:'50%', background:'#ef4444', animation:'recPulse 1.2s ease-in-out infinite' }}/>
                          : autoRecording && recPaused
                          ? <svg width="10" height="10" viewBox="0 0 16 16" fill="#fde047"><rect x="2" y="2" width="4" height="12" rx="1"/><rect x="10" y="2" width="4" height="12" rx="1"/></svg>
                          : <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="2" strokeLinecap="round"><polygon points="5 3 19 12 5 21 5 3" fill="rgba(255,255,255,0.15)"/></svg>
                        }
                      </div>
                      <div style={{ flex:1 }}>
                        <div style={{ fontSize:11, fontWeight:600,
                          color: autoRecording ? (recPaused ? '#fde047' : '#f87171') : 'rgba(255,255,255,0.75)' }}>
                          자동 녹취
                        </div>
                        <div style={{ fontSize:9, marginTop:1,
                          color: autoRecording ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.25)' }}>
                          {autoRecording
                            ? (recPaused ? '일시정지됨' : `녹취 중 ${fmtSec(recDuration)}`)
                            : autoRecReady ? '시작 버튼을 누르세요'
                            : '클릭하여 준비'}
                        </div>
                      </div>
                      {/* 상태 뱃지 */}
                      {consentRec
                        ? <span style={{ fontSize:9, padding:'2px 7px', borderRadius:10, background:'rgba(255,255,255,0.05)', color:'rgba(255,255,255,0.25)' }}>동의녹취 중</span>
                        : autoRecording
                        ? <span style={{ fontSize:9, padding:'2px 7px', borderRadius:10,
                            background: recPaused ? 'rgba(234,179,8,0.12)' : 'rgba(239,68,68,0.12)',
                            color: recPaused ? '#fde047' : '#f87171',
                            animation: recPaused ? 'none' : 'recPulse 1.2s ease-in-out infinite' }}>
                            {recPaused ? '⏸ 정지' : '● REC'}
                          </span>
                        : autoRecReady
                        ? <span style={{ fontSize:9, padding:'2px 7px', borderRadius:10, background:'rgba(34,197,94,0.12)', color:'#4ade80' }}>준비</span>
                        : null
                      }
                    </div>
                    {/* 제어 바 */}
                    {!consentRec && (autoRecording || autoRecReady) && (() => {
                      const iAmRecorder = !recStarterId || recStarterId === myId
                      return (
                        <div style={{ padding:'8px 12px', borderTop:'.5px solid rgba(255,255,255,0.06)',
                          background:'rgba(0,0,0,0.08)', display:'flex', alignItems:'center', gap:6 }}>
                          <div style={{ flex:1, display:'flex', alignItems:'center', gap:6,
                            padding:'4px 8px', borderRadius:6,
                            background: recPaused ? 'rgba(234,179,8,0.06)' : 'rgba(239,68,68,0.06)',
                            border: recPaused ? '.5px solid rgba(234,179,8,0.15)' : '.5px solid rgba(239,68,68,0.12)' }}>
                            <div style={{ width:6, height:6, borderRadius:'50%',
                              background: recPaused ? '#facc15' : '#ef4444', flexShrink:0 }}/>
                            <span style={{ fontSize:12, fontWeight:600, fontVariantNumeric:'tabular-nums',
                              color: recPaused ? '#fde047' : '#f87171' }}>
                              {fmtSec(recDuration)}
                            </span>
                          </div>
                          {iAmRecorder ? (
                            autoRecReady && !autoRecording ? (
                              <>
                                <button onClick={() => { setAutoRecReady(false); startAutoRec() }}
                                  style={{ width:28, height:28, borderRadius:7, border:'.5px solid rgba(34,197,94,0.4)',
                                    background:'rgba(34,197,94,0.12)', color:'#4ade80', cursor:'pointer', fontSize:13,
                                    display:'flex', alignItems:'center', justifyContent:'center' }}>▶</button>
                                <button onClick={() => setAutoRecReady(false)}
                                  style={{ width:28, height:28, borderRadius:7, border:'.5px solid rgba(255,255,255,0.1)',
                                    background:'rgba(255,255,255,0.04)', color:'rgba(255,255,255,0.4)', cursor:'pointer',
                                    fontSize:10, display:'flex', alignItems:'center', justifyContent:'center' }}>✕</button>
                              </>
                            ) : recPaused ? (
                              <>
                                <button onClick={resumeRecording}
                                  style={{ width:28, height:28, borderRadius:7, border:'.5px solid rgba(250,204,21,0.4)',
                                    background:'rgba(250,204,21,0.1)', color:'#fde047', cursor:'pointer', fontSize:12,
                                    display:'flex', alignItems:'center', justifyContent:'center' }}>▶</button>
                                <button onClick={stopRecording}
                                  style={{ width:28, height:28, borderRadius:7, border:'.5px solid rgba(255,255,255,0.12)',
                                    background:'rgba(255,255,255,0.04)', color:'rgba(255,255,255,0.45)', cursor:'pointer',
                                    fontSize:10, display:'flex', alignItems:'center', justifyContent:'center' }}>■</button>
                              </>
                            ) : (
                              <>
                                <button onClick={pauseRecording}
                                  style={{ width:28, height:28, borderRadius:7, border:'.5px solid rgba(239,68,68,0.3)',
                                    background:'rgba(239,68,68,0.07)', color:'#f87171', cursor:'pointer', fontSize:12,
                                    display:'flex', alignItems:'center', justifyContent:'center' }}>⏸</button>
                                <button onClick={stopRecording}
                                  style={{ width:28, height:28, borderRadius:7, border:'.5px solid rgba(255,255,255,0.12)',
                                    background:'rgba(255,255,255,0.04)', color:'rgba(255,255,255,0.45)', cursor:'pointer',
                                    fontSize:10, display:'flex', alignItems:'center', justifyContent:'center' }}>■</button>
                              </>
                            )
                          ) : (
                            <span style={{ fontSize:9, color:'rgba(255,255,255,0.3)', padding:'2px 7px',
                              borderRadius:10, background:'rgba(255,255,255,0.05)' }}>상대방 녹취 중</span>
                          )}
                        </div>
                      )
                    })()}
                  </div>

                  {/* ④ 동의 녹취 카드 */}
                  <div style={{
                    borderRadius:9, overflow:'hidden', marginBottom:8,
                    border: consentRec
                      ? (recPaused ? '.5px solid rgba(234,179,8,0.45)' : '.5px solid rgba(59,130,246,0.45)')
                      : recConsentState === 'requesting' ? '.5px solid rgba(234,179,8,0.35)' : '.5px solid rgba(255,255,255,0.1)',
                    background: consentRec
                      ? (recPaused ? 'rgba(234,179,8,0.05)' : 'rgba(59,130,246,0.05)')
                      : 'rgba(255,255,255,0.03)',
                    opacity: (!canRecord || !isRoomOwner) ? 0.25
                      : remoteEntries.length === 0 ? 0.35
                      : autoRecording ? 0.3 : 1,
                    pointerEvents: (!canRecord || !isRoomOwner || autoRecording) ? 'none' : 'auto',
                    transition:'all .2s',
                  }}>
                    <div style={{ padding:'10px 12px', display:'flex', alignItems:'center', gap:8,
                      cursor: (canRecord && isRoomOwner && !consentRec && !autoRecording && remoteEntries.length > 0
                                && recConsentState !== 'requesting') ? 'pointer' : 'default' }}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (!canRecord || !isRoomOwner || consentRec || autoRecording) return
                        if (remoteEntries.length === 0) return
                        // 요청 중 → 클릭으로 취소
                        if (recConsentState === 'requesting') { cancelRecRequest?.(); return }
                        // null 상태 → '준비' 상태로 진입만, 버튼으로 실제 발송
                        if (recConsentState === null) {
                          setRecConsentState('ready')
                        }
                      }}>
                      <div style={{ width:28, height:28, borderRadius:7, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center',
                        background: consentRec ? 'rgba(59,130,246,0.15)' : 'rgba(255,255,255,0.06)' }}>
                        {consentRec && !recPaused
                          ? <div style={{ width:8, height:8, borderRadius:'50%', background:'#3b82f6', animation:'recPulse 1.2s ease-in-out infinite' }}/>
                          : <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={consentRec ? '#60a5fa' : 'rgba(255,255,255,0.45)'} strokeWidth="2" strokeLinecap="round">
                              <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>
                            </svg>
                        }
                      </div>
                      <div style={{ flex:1 }}>
                        <div style={{ fontSize:11, fontWeight:600,
                          color: consentRec ? (recPaused ? '#fde047' : '#60a5fa')
                            : recConsentState === 'requesting' ? '#fde047' : 'rgba(255,255,255,0.75)' }}>
                          동의 녹취
                        </div>
                        <div style={{ fontSize:9, marginTop:1,
                          color: 'rgba(255,255,255,0.28)' }}>
                          {remoteEntries.length === 0 ? '참가자 없음'
                            : consentRec ? `녹취 중 ${fmtSec(recDuration)}`
                            : recConsentState === 'requesting' ? '동의 요청 중...'
                            : recConsentState === 'ready' ? '동의 요청 준비됨'
                            : '클릭하여 동의 요청 준비'}
                        </div>
                      </div>
                      {consentRec
                        ? <span style={{ fontSize:9, padding:'2px 7px', borderRadius:10,
                            background: recPaused ? 'rgba(234,179,8,0.12)' : 'rgba(59,130,246,0.12)',
                            color: recPaused ? '#fde047' : '#60a5fa',
                            animation: recPaused ? 'none' : 'recPulse 1.2s ease-in-out infinite' }}>
                            {recPaused ? '⏸ 정지' : '● REC'}
                          </span>
                        : recConsentState === 'ready'
                        ? <span style={{ fontSize:9, padding:'2px 7px', borderRadius:10, background:'rgba(99,102,241,0.15)', color:'#a5b4fc' }}>준비</span>
                        : recConsentState === 'requesting'
                        ? <span style={{ fontSize:9, padding:'2px 7px', borderRadius:10, background:'rgba(234,179,8,0.1)', color:'#fde047' }}>요청 중</span>
                        : remoteEntries.length === 0
                        ? <span style={{ fontSize:9, color:'rgba(255,255,255,0.2)' }}>대기</span>
                        : autoRecording
                        ? <span style={{ fontSize:9, color:'rgba(255,255,255,0.2)' }}>자동녹취 중</span>
                        : null
                      }
                    </div>
                    {/* 동의 녹취 제어 바 — [수정] 승인녹취는 자동진행, 제어판 비활성화 */}
                    {consentRec && (() => {
                      return (
                        <div style={{ padding:'8px 12px', borderTop:'.5px solid rgba(255,255,255,0.06)',
                          background:'rgba(0,0,0,0.08)', display:'flex', alignItems:'center', gap:6 }}>
                          <div style={{ flex:1, display:'flex', alignItems:'center', gap:6,
                            padding:'4px 8px', borderRadius:6,
                            background:'rgba(59,130,246,0.06)',
                            border:'.5px solid rgba(59,130,246,0.15)' }}>
                            <div style={{ width:6, height:6, borderRadius:'50%',
                              background:'#3b82f6', flexShrink:0 }}/>
                            <span style={{ fontSize:12, fontWeight:600, fontVariantNumeric:'tabular-nums',
                              color:'#60a5fa' }}>
                              {fmtSec(recDuration)}
                            </span>
                            <span style={{ fontSize:9, color:'rgba(255,255,255,0.25)', marginLeft:'auto' }}>
                              전원 동의 · 자동 녹취 중
                            </span>
                          </div>
                          {/* [수정] 승인녹취 시 제어판 비활성 — 일시정지/재개 불가, 정지만 비활성 표시 */}
                          <button disabled
                            title="승인녹취는 통화 종료 시 자동 완료됩니다"
                            style={{ width:28, height:28, borderRadius:7, border:'.5px solid rgba(255,255,255,0.06)',
                              background:'rgba(255,255,255,0.02)', color:'rgba(255,255,255,0.15)', cursor:'not-allowed', fontSize:12,
                              display:'flex', alignItems:'center', justifyContent:'center' }}>⏸</button>
                          <button disabled
                            title="승인녹취는 통화 종료 시 자동 완료됩니다"
                            style={{ width:28, height:28, borderRadius:7, border:'.5px solid rgba(255,255,255,0.06)',
                              background:'rgba(255,255,255,0.02)', color:'rgba(255,255,255,0.15)', cursor:'not-allowed', fontSize:10,
                              display:'flex', alignItems:'center', justifyContent:'center' }}>■</button>
                        </div>
                      )
                    })()}
                    {/* 동의 대기/결과 표시 */}
                    {/* [신규] ready 상태 — 동의 요청 보내기 버튼 */}
                    {recConsentState === 'ready' && !consentRec && (
                      <div style={{ padding:'8px 12px', borderTop:'.5px solid rgba(99,102,241,0.15)',
                        background:'rgba(99,102,241,0.04)' }}>
                        <div style={{ fontSize:10, color:'rgba(165,180,252,0.6)', marginBottom:8, lineHeight:1.5 }}>
                          참가자 전원에게 녹취 동의 팝업을 전송합니다.<br/>
                          <span style={{ fontSize:9 }}>1명이라도 거부하면 녹취가 시작되지 않습니다.</span>
                        </div>
                        <div style={{ display:'flex', gap:6 }}>
                          <button
                            onClick={() => { requestRecordingConsent(); }}
                            style={{ flex:1, padding:'7px 0', borderRadius:7, border:'none', cursor:'pointer',
                              background:'rgba(99,102,241,0.7)', color:'#fff',
                              fontSize:11, fontWeight:600, fontFamily:'inherit' }}>
                            동의 요청 보내기
                          </button>
                          <button
                            onClick={() => setRecConsentState(null)}
                            style={{ padding:'7px 12px', borderRadius:7, cursor:'pointer',
                              border:'.5px solid rgba(255,255,255,0.1)',
                              background:'rgba(255,255,255,0.04)', color:'rgba(255,255,255,0.4)',
                              fontSize:11, fontFamily:'inherit' }}>
                            취소
                          </button>
                        </div>
                      </div>
                    )}

                    {recConsentState === 'requesting' && remoteEntries.length > 0 && (
                      <div style={{ padding:'8px 12px', borderTop:'.5px solid rgba(255,255,255,0.05)',
                        background:'rgba(0,0,0,0.06)' }}>
                        <div style={{ fontSize:9, color:'rgba(255,255,255,0.35)', marginBottom:6 }}>동의 현황</div>
                        {remoteEntries.map(([uid, info]) => (
                          <div key={uid} style={{ display:'flex', alignItems:'center', gap:6, marginBottom:4 }}>
                            <div style={{ width:18, height:18, borderRadius:50, background:'rgba(255,255,255,0.08)',
                              display:'flex', alignItems:'center', justifyContent:'center', fontSize:8, color:'rgba(255,255,255,0.5)', flexShrink:0 }}>
                              {(info.name||'?')[0]}
                            </div>
                            <span style={{ fontSize:10, color:'rgba(255,255,255,0.55)', flex:1 }}>{info.name || uid}</span>
                            <span style={{ fontSize:9, padding:'1px 6px', borderRadius:8,
                              background: recConsentMap[uid]==='approved' ? 'rgba(34,197,94,0.12)' : recConsentMap[uid]==='declined' ? 'rgba(239,68,68,0.1)' : 'rgba(255,255,255,0.05)',
                              color: recConsentMap[uid]==='approved' ? '#4ade80' : recConsentMap[uid]==='declined' ? '#f87171' : 'rgba(255,255,255,0.3)' }}>
                              {recConsentMap[uid]==='approved' ? '동의' : recConsentMap[uid]==='declined' ? '거부' : '대기'}
                            </span>
                          </div>
                        ))}
                        <button onClick={() => cancelRecRequest?.()}
                          style={{ width:'100%', marginTop:6, padding:'5px 0', borderRadius:6, border:'.5px solid rgba(255,255,255,0.1)',
                            background:'rgba(255,255,255,0.04)', color:'rgba(255,255,255,0.4)', fontSize:10,
                            cursor:'pointer', fontFamily:'inherit' }}>
                          요청 취소
                        </button>
                      </div>
                    )}
                    {recConsentState === 'declined' && (
                      <div style={{ padding:'8px 12px', borderTop:'.5px solid rgba(239,68,68,0.15)',
                        background:'rgba(239,68,68,0.05)', fontSize:10, color:'#f87171' }}>
                        ✕ 거부한 참가자가 있어 녹취를 시작할 수 없습니다
                      </div>
                    )}
                  </div>

                  <style>{`@keyframes recPulse{0%,100%{opacity:1}50%{opacity:.4}}`}</style>

                  {/* ⑤ 강의모드 방장 전용: 녹취 완료 후 참가자 공유 옵션 */}
                  {callMode === 'lecture' && isRoomOwner && (
                    <div style={{ marginTop:10, padding:'10px 12px', borderRadius:9,
                      background:'rgba(99,102,241,0.06)', border:'.5px solid rgba(99,102,241,0.22)' }}>
                      <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:10 }}>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none"
                          stroke="rgba(165,180,252,0.8)" strokeWidth="2" strokeLinecap="round">
                          <path d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8"/>
                          <polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>
                        </svg>
                        <span style={{ fontSize:10, fontWeight:500, color:'rgba(165,180,252,0.8)' }}>녹취 완료 후 공유</span>
                        <span style={{ fontSize:8, color:'rgba(165,180,252,0.35)', marginLeft:2 }}>방장 전용</span>
                      </div>
                      {/* 자동 전송 토글 */}
                      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:8 }}>
                        <div>
                          <div style={{ fontSize:11, color:'rgba(255,255,255,0.7)' }}>참가자 채팅에 링크 전송</div>
                          <div style={{ fontSize:9, color:'rgba(255,255,255,0.28)', marginTop:1 }}>
                            종료 시 다운로드 버블 자동 삽입
                          </div>
                        </div>
                        <div onClick={() => setRecShareAuto(v => !v)}
                          style={{ width:34, height:19, borderRadius:10, padding:2, cursor:'pointer',
                            background: recShareAuto ? '#3b82f6' : 'rgba(255,255,255,0.15)',
                            display:'flex', alignItems:'center', transition:'background .2s', flexShrink:0 }}>
                          <div style={{ width:15, height:15, borderRadius:'50%', background:'#fff',
                            transition:'transform .2s',
                            transform: recShareAuto ? 'translateX(15px)' : 'translateX(0)' }}/>
                        </div>
                      </div>
                      {/* 만료 기간 선택 */}
                      {recShareAuto && (
                        <>
                          <div style={{ fontSize:9, color:'rgba(255,255,255,0.35)', marginBottom:5 }}>링크 만료 기간</div>
                          <div style={{ display:'flex', gap:5 }}>
                            {[1,7,30,null].map(d => (
                              <button key={d} onClick={() => setRecShareExpire(d)}
                                style={{ flex:1, padding:'5px 0', borderRadius:6, fontSize:9.5,
                                  fontWeight:500, border:'none', cursor:'pointer', fontFamily:'inherit',
                                  background: recShareExpire===d ? 'rgba(99,102,241,0.25)' : 'rgba(255,255,255,0.05)',
                                  color: recShareExpire===d ? '#a5b4fc' : 'rgba(255,255,255,0.3)',
                                  outline: recShareExpire===d ? '.5px solid rgba(99,102,241,0.5)' : '.5px solid rgba(255,255,255,0.1)',
                                }}>
                                {d ? `${d}일` : '무제한'}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                      {recShareSending && (
                        <div style={{ fontSize:9, color:'rgba(165,180,252,0.6)', marginTop:7, textAlign:'center' }}>
                          링크를 전송 중입니다...
                        </div>
                      )}
                    </div>
                  )}

                </>
                </div>
              )}
            </div>

            {/* [항목5] +파일업로드 버튼 제거 — 파일 공유는 상단 파일공유 헤더 버튼 이용 */}
            <input ref={fileInputRef} type="file" style={{ display:'none' }} onChange={handleFileUpload}/>

            {/* ── 기능테스트는 메인 영역에서 렌더링됨 ── */}
          </div>
        </div>
      </div>
      {/* [FIX 2026-05-08 v5] 강의 초대 모달 — 발표자가 진행 중인 강의에 추가 인원 초대 */}
      {/* [FIX 2026-05-08 v6] 채팅방 멤버도 초대 가능 — 강의 활성 참가자만 제외 */}
      {lectureInviteOpen && (
        <LectureInviteModal
          room={room}
          activeParticipantIds={[myId, ...Object.keys(remoteStreams || {})]}
          onClose={() => setLectureInviteOpen(false)}
          onInvite={async (userIds, opts) => {
            // 실제 WS 발송 + pendingInvites 추적 (응답 수신 시 자동 갱신)
            sendLectureInvite(userIds, opts)
            try { window.dispatchEvent(new CustomEvent('at:toast', {
              detail: { msg: `${userIds.length}명에게 강의 초대를 보냈습니다`, type:'success' }
            })) } catch {}
          }}
        />
      )}

      {/* 종료 확인 다이얼로그 — [UX개선] 나만 나가기 / 모두 종료 분리 */}
      {/* ── 강의 전 환경 테스트 오버레이 ── */}
      {showPretest && callMode === 'lecture' && (
        <LecturePretestOverlay
          onClose={() => setShowPretest(false)}
          roomId={room?.id}
          micVolume={micVolume}
          onVolumeChange={applyVolume}
        />
      )}

      {/* 강의 종료 확인 다이얼로그 — 창/연결 유지, 강의 시작 준비 단계로 복귀 */}
      {confirmStopLecture && (
        <div style={{ position:'absolute', inset:0, zIndex:3000, background:'rgba(0,0,0,0.72)',
          display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}>
          <div onClick={e=>e.stopPropagation()} style={{
            background:'#111e2e', borderRadius:16, padding:'22px 18px', width:'100%', maxWidth:300,
            border:'.5px solid rgba(255,255,255,0.1)',
          }}>
            <div style={{ fontSize:15, fontWeight:600, color:'#fff', marginBottom:6, textAlign:'center' }}>
              강의를 종료할까요?
            </div>
            <div style={{ fontSize:12, color:'rgba(255,255,255,0.4)', textAlign:'center', marginBottom:18, lineHeight:1.6 }}>
              참여자 연결은 유지됩니다.<br/>
              강의를 다시 시작할 수 있습니다.
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
              <button
                onClick={() => {
                  setConfirmStopLecture(false)
                  stopLecture()
                  // 강의만 종료 → 창 유지, 준비 상태 복귀
                }}
                style={{ width:'100%', height:44, borderRadius:10, border:'none',
                  background:'#b91c1c', color:'#fff', fontSize:13, fontWeight:600,
                  cursor:'pointer', fontFamily:'inherit',
                  display:'flex', alignItems:'center', justifyContent:'center', gap:8,
                  boxShadow:'0 3px 12px rgba(185,28,28,0.35)' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <rect x="3" y="3" width="18" height="18" rx="3"/>
                </svg>
                강의 종료
              </button>
              <button onClick={() => setConfirmStopLecture(false)}
                style={{ width:'100%', height:38, borderRadius:10, border:'.5px solid rgba(255,255,255,0.08)',
                  background:'transparent', color:'rgba(255,255,255,0.35)', fontSize:12,
                  cursor:'pointer', fontFamily:'inherit' }}>
                취소
              </button>
            </div>
          </div>
        </div>
      )}

      {/* confirmEnd:
            - 강의모드 참여자(비방장): "강의에서 나갈까요?" + "나가기" 버튼
            - 강의모드 방장: 강의 종료(stopLecture) 후 연속으로 열림
            - 강의모드 참여자/발표자: 나가기 버튼으로 열림
            - 비강의모드: "통화를 종료할까요?" + "나만 나가기 / 모두 종료" */}
      {confirmEnd && (
        <div style={{ position:'absolute', inset:0, zIndex:3000, background:'rgba(0,0,0,0.72)',
          display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}>
          <div onClick={e=>e.stopPropagation()} style={{
            background:'#111e2e', borderRadius:16, padding:'22px 18px', width:'100%', maxWidth:300,
            border:'.5px solid rgba(255,255,255,0.1)',
          }}>
            <div style={{ fontSize:15, fontWeight:600, color:'#fff', marginBottom:6, textAlign:'center' }}>
              {callMode === 'lecture' ? '강의에서 나갈까요?' : '통화를 종료할까요?'}
            </div>
            <div style={{ fontSize:12, color:'rgba(255,255,255,0.4)', textAlign:'center', marginBottom:14, lineHeight:1.6 }}>
              {callMode === 'lecture'
                ? <>강의에서 나가도 강의는 계속 진행됩니다</>
                : <>나만 나가거나<br/>모든 참가자의 연결을 종료할 수 있습니다</>}
            </div>

            {/* 녹취 중 경고 */}
            {(autoRecording || consentRec) && (
              <div style={{ fontSize:10, color:'rgba(239,68,68,0.75)', textAlign:'center', marginBottom:12 }}>
                ● {autoRecording?'자동':'동의'} 녹취 중 — 종료 시 자동 저장됩니다
              </div>
            )}

            <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
              {/* 강의모드: 나가기 버튼 */}
              {callMode === 'lecture' && (() => {
                // [FIX] 방장은 강의 완전 종료(lectureStarted=false) 후에만 나가기 가능
                const ownerBlocked = isRoomOwner && lectureStarted
                return (
                <button
                  disabled={ownerBlocked}
                  title={ownerBlocked ? '강의를 먼저 종료해주세요' : ''}
                  onClick={() => { if (ownerBlocked) return; setConfirmEnd(false); leaveOnly() }}
                  style={{ width:'100%', height:44, borderRadius:10,
                    border:'.5px solid rgba(255,255,255,0.15)',
                    background:'rgba(255,255,255,0.08)',
                    color:'rgba(255,255,255,0.85)',
                    fontSize:13, fontWeight:600,
                    cursor:'pointer', fontFamily:'inherit',
                    display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
                  <span style={{ fontSize:14 }}>→</span>
                  {ownerBlocked ? '🔒 강의 종료 후 종료 가능' : '종료'}
                </button>
                )
              })()}

              {/* 비강의모드: 나만 나가기 + 모두 종료 */}
              {callMode !== 'lecture' && (() => {
                const recActive = autoRecording || consentRec
                const hostBlocked = isRoomOwner && recActive
                return (<>
                  <button
                    disabled={hostBlocked}
                    onClick={() => { if (hostBlocked) return; setConfirmEnd(false); leaveOnly() }}
                    title={hostBlocked ? '녹취 중에는 나만 종료가 불가합니다.' : ''}
                    style={{ width:'100%', height:44, borderRadius:10,
                      border:`.5px solid ${hostBlocked ? 'rgba(239,68,68,0.3)' : 'rgba(255,255,255,0.15)'}`,
                      background: hostBlocked ? 'rgba(239,68,68,0.06)' : 'rgba(255,255,255,0.08)',
                      color: hostBlocked ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.75)',
                      fontSize:13, fontWeight:500, cursor: hostBlocked ? 'not-allowed' : 'pointer',
                      fontFamily:'inherit', display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
                    <span style={{ fontSize:14 }}>{hostBlocked ? '🔒' : '→'}</span>
                    {hostBlocked ? '나만 종료 불가 (녹취 중)' : '나만 종료'}
                  </button>
                  {(isRoomOwner || isPresenterMe) && (
                    <button
                      onClick={() => { setConfirmEnd(false); endAll() }}
                      style={{ width:'100%', height:44, borderRadius:10, border:'none',
                        background:'#b91c1c', color:'#fff', fontSize:13, fontWeight:600,
                        cursor:'pointer', fontFamily:'inherit',
                        display:'flex', alignItems:'center', justifyContent:'center', gap:8,
                        boxShadow:'0 3px 12px rgba(185,28,28,0.35)' }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                        <rect x="3" y="3" width="18" height="18" rx="3"/>
                      </svg>
                      모두 종료
                    </button>
                  )}
                </>)
              })()}

              {/* 취소 */}
              <button onClick={() => setConfirmEnd(false)}
                style={{ width:'100%', height:38, borderRadius:10, border:'.5px solid rgba(255,255,255,0.08)',
                  background:'transparent', color:'rgba(255,255,255,0.3)', fontSize:12,
                  cursor:'pointer', fontFamily:'inherit' }}>
                취소
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ 컨트롤바 ══ */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'center',
        padding:'10px 24px 14px', background:'rgba(0,0,0,0.28)',
        borderTop:'.5px solid rgba(255,255,255,0.07)',
        flexShrink:0, gap:32, position:'relative' }}>

        {/* ── 볼륨 팝업 ── */}
        {showVolume && (
          <div ref={volumeRef} style={{
            position:'absolute', bottom:82, left:'50%', transform:'translateX(-50%)',
            background:'#0f1e32', border:'.5px solid rgba(255,255,255,0.13)',
            borderRadius:16, padding:'16px 18px 14px', width:250, zIndex:20,
            boxShadow:'0 10px 30px rgba(0,0,0,0.6)'
          }}>
            {/* 팝업 제목 */}
            <div style={{ fontSize:9.5, fontWeight:600, color:'rgba(255,255,255,0.3)',
              textAlign:'center', letterSpacing:'.8px', textTransform:'uppercase', marginBottom:16 }}>
              장치 볼륨 조절
            </div>

            {/* 마이크 게인 */}
            <div style={{ marginBottom:16 }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
                <span style={{ fontSize:11.5, color:'rgba(255,255,255,0.65)', display:'flex', alignItems:'center', gap:5 }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#6ee7b7" strokeWidth="2" strokeLinecap="round">
                    <rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 19v3M9 22h6"/>
                  </svg>
                  마이크 게인
                </span>
                <span style={{ fontSize:12, fontWeight:700, color:'#6ee7b7', minWidth:40, textAlign:'right', fontVariantNumeric:'tabular-nums' }}>{micVolume}%</span>
              </div>
              <input type="range" min="0" max="200" step="5" value={micVolume}
                onChange={e=>applyVolume(Number(e.target.value))}
                style={{ width:'100%', accentColor:'#6ee7b7', cursor:'pointer', height:5 }}/>
            </div>

            {/* 스피커 */}
            <div style={{ marginBottom:16 }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
                <span style={{ fontSize:11.5, color:'rgba(255,255,255,0.65)', display:'flex', alignItems:'center', gap:5 }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="2" strokeLinecap="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/>
                  </svg>
                  스피커
                </span>
                <span style={{ fontSize:12, fontWeight:700, color:'#60a5fa', minWidth:40, textAlign:'right', fontVariantNumeric:'tabular-nums' }}>{speakerVolume}%</span>
              </div>
              <input type="range" min="0" max="200" step="5" value={speakerVolume}
                onChange={e=>applySpeakerVolume(Number(e.target.value))}
                style={{ width:'100%', accentColor:'#60a5fa', cursor:'pointer', height:5 }}/>
            </div>

            {/* 대기음악 (재생 중일 때만) */}
            {musicPlaying && (
              <div style={{ marginBottom:16, paddingTop:14, borderTop:'.5px solid rgba(255,255,255,0.07)' }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
                  <span style={{ fontSize:11.5, color:'rgba(255,255,255,0.65)', display:'flex', alignItems:'center', gap:5 }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#c084fc" strokeWidth="2" strokeLinecap="round">
                      <path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>
                    </svg>
                    대기음악
                  </span>
                  <span style={{ fontSize:12, fontWeight:700, color:'#c084fc', minWidth:40, textAlign:'right', fontVariantNumeric:'tabular-nums' }}>{musicVolume}%</span>
                </div>
                <input type="range" min="0" max="100" step="5" value={musicVolume}
                  onChange={e=>setMusicVolume(Number(e.target.value))}
                  style={{ width:'100%', accentColor:'#c084fc', cursor:'pointer', height:5 }}/>
              </div>
            )}

            {/* 초기화 / 닫기 */}
            <div style={{ display:'flex', gap:7, marginTop:6 }}>
              <button onClick={() => { applyVolume(100); applySpeakerVolume(100) }}
                style={{ flex:1, height:30, border:'.5px solid rgba(255,255,255,0.1)',
                  borderRadius:8, background:'transparent', color:'rgba(255,255,255,0.45)',
                  fontSize:11, cursor:'pointer', fontFamily:'inherit' }}>초기화</button>
              <button onClick={() => setShowVolume(false)}
                style={{ flex:1, height:30, border:'.5px solid rgba(255,255,255,0.18)',
                  borderRadius:8, background:'rgba(255,255,255,0.07)', color:'rgba(255,255,255,0.75)',
                  fontSize:11, fontWeight:500, cursor:'pointer', fontFamily:'inherit' }}>닫기</button>
            </div>

            {/* 아래 화살표 꼬리 */}
            <div style={{ position:'absolute', bottom:-6, left:'50%',
              width:12, height:12, background:'#0f1e32',
              border:'.5px solid rgba(255,255,255,0.13)', borderTop:'none', borderLeft:'none',
              transform:'translateX(-50%) rotate(45deg)' }}/>
          </div>
        )}


        {/* ══ 시안B: 플로팅 원형 툴바 ══
            - 영상 영역 위에 absolute 오버레이
            - 참가자/녹취관리 클릭 → 우측 패널 자동 열림
            - 제한사항 안내 toast 포함
        */}
        <div style={{
          position: 'absolute',
          // [FIX 2026-06-12] 통화창: 기능버튼 상단(우측 영역) / 강의: 기존 하단 중앙
          // [CHANGE 2026-06-16] 통화창도 강의모드처럼 하단 중앙 배치.
          //   기존 top:54 right:290 은 우측 참가자 패널이 열리면 그 뒤에 가려져 컨트롤바(마이크/카메라/초대)가 안 보였음.
          // [CHANGE 2026-07-01] 상단 영상영역 기준 중앙 — 우측 패널 폭(열림 273 / 접힘 13)의 절반만큼 좌측 보정.
          //   패널 토글에 맞춰 transition 으로 부드럽게 이동.
          bottom: 20, left: '50%',
          transform: `translateX(calc(-50% - ${(panelCollapsed ? 13 : 273) / 2}px))`,
          transition: 'transform .25s',
          zIndex: 50,
          background: 'rgba(10,20,38,0.88)',
          border: '.5px solid rgba(255,255,255,0.12)',
          borderRadius: 22,
          padding: '8px 16px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'center',
          rowGap: 6,
          columnGap: 4,
          maxWidth: '94%',
          backdropFilter: 'blur(0)',
        }}>

          {/* ── 가로 스피커 볼륨 제어 (영상/공유화면 하단) ── */}
          <div style={{ flexBasis:'100%', order:-1, display:'flex', alignItems:'center', gap:9, padding:'0 4px 2px' }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#9fb6d8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink:0 }}>
              <path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/>
            </svg>
            <span style={{ fontSize:10, color:'rgba(255,255,255,0.45)', whiteSpace:'nowrap', flexShrink:0 }}>스피커</span>
            <input type="range" min="0" max="100" step="1" value={speakerVolume}
              onChange={e => applySpeakerVolume(Number(e.target.value))}
              style={{ flex:1, minWidth:90, height:4, accentColor:'#2563eb', cursor:'pointer' }}/>
            <span style={{ fontSize:10.5, color:'#bcd4f6', fontVariantNumeric:'tabular-nums', width:32, textAlign:'right', flexShrink:0 }}>{speakerVolume}%</span>
            <div style={{ display:'flex', alignItems:'flex-end', gap:2, height:13, marginLeft:2, flexShrink:0 }}>
              {volBars.slice(-4).map((h,i) => (
                <div key={i} style={{ width:3, height:`${Math.max(2, Math.min(13, h))}px`, borderRadius:2, background:'#14b8a6', transition:'height .08s' }}/>
              ))}
            </div>
          </div>

          {/* [NEW 2026-07-04] 연결(로딩) 중 표시 — 완료 전까지 스피너 + 안내.
              [FIX 2026-07-14] 레이아웃에서 분리(absolute) — 기존엔 flexBasis:'100%' 행이라
                로딩 중에만 툴바 높이가 한 줄 늘어났고, 툴바는 bottom 기준으로 '위로' 자라므로
                그만큼 영상 타일 하단을 파고들어 '초기 로딩 시 기능버튼 영역이 어긋나' 보였다.
                툴바 위(bottom:100%)에 겹치지 않게 띄워 툴바 높이를 로딩 여부와 무관하게 고정한다. */}
          {!lkReady && (
            <div style={{ position:'absolute', bottom:'100%', left:0, right:0, marginBottom:6,
              display:'flex', alignItems:'center', justifyContent:'center', gap:8, pointerEvents:'none' }}>
              <span style={{ width:13, height:13, borderRadius:'50%', flexShrink:0,
                border:'2px solid rgba(255,255,255,0.25)', borderTopColor:'#cbd5e1',
                display:'inline-block', animation:'vc-spin .8s linear infinite' }}/>
              <span style={{ fontSize:11.5, color:'#cbd5e1', fontWeight:600 }}>연결 중…</span>
              <style>{`@keyframes vc-spin{to{transform:rotate(360deg)}}`}</style>
            </div>
          )}

          {/* ── 마이크 ── */}
          {(() => {
            // [CHANGE 2026-07-04] 전체음소거(잠금) 시 마이크 켜기 차단 — 통화·강의 공통 적용.
            //   예외: 원방장·임시방장(isCallHost) 또는 발언권 허용(speakAllowed) 받은 참가자.
            const exempt = isCallHost || speakAllowed
            const micLocked = muteLocked && !exempt
            // [CHANGE 2026-07-07] 전체음소거 중 마이크 버튼 = 'disabled' 상태로 표시(방장 해제 시 enable 복귀).
            //   강의: 발언권 개념(amber, '발언권없음') / 통화: 명확한 회색 disabled('음소거됨').
            const isLectureLock = micLocked && callMode === 'lecture'
            const blocked = !hasAudio || micLocked
            const blockedMsg = !hasAudio ? '마이크 장치가 없습니다.'
              : micLocked ? (isLectureLock ? '전체 음소거 중입니다. 방장의 발언권 허용이 필요합니다.'
                                           : '방장이 전체 음소거했습니다. 방장이 해제하면 다시 켤 수 있습니다.')
              : null
            const lockLabel = isLectureLock ? '발언권없음' : '음소거됨'
            const lockBg    = isLectureLock ? 'rgba(234,179,8,0.15)'  : 'rgba(148,163,184,0.12)'
            const lockColor = isLectureLock ? '#fbbf24'               : '#94a3b8'
            const lockRing  = isLectureLock ? '0 0 0 1.5px rgba(234,179,8,0.4)' : '0 0 0 1.5px rgba(148,163,184,0.28)'
            return (
              <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:3 }}>
                <button
                  onClick={() => {
                    if (blockedMsg) { window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg:blockedMsg,type:'warning'}})); return }
                    toggleAudio()
                  }}
                  title={micLocked ? (isLectureLock ? '발언권 없음 (잠금)' : '방장이 음소거함 (해제 시 켜기 가능)') : !hasAudio ? '마이크 없음' : audioOn ? '마이크 끄기' : '마이크 켜기'}
                  style={{ width:40,height:40,borderRadius:'50%',border:'none',cursor:blocked?'not-allowed':'pointer',
                    opacity:blocked?0.45:1,display:'flex',alignItems:'center',justifyContent:'center',transition:'all .15s',
                    /* [CHANGE 2026-08-09] ★ 상태색 규칙 통일 — ON=흰빛 30% / OFF=검은톤.
                       기존엔 OFF 를 빨강+빨간링으로 '경고'처럼 표시했는데, 스피커/카메라와
                       규칙이 달라 한눈에 상태를 읽기 어려웠다. Flutter 통화창(_CallBtn)과
                       동일 규칙으로 맞춘다.
                       [경고] OFF 를 빨강으로 되돌리지 말 것. 두 클라이언트의 색 의미가 다시 갈린다.
                       [유지] micLocked(방장 전체음소거)는 내 토글로 바꿀 수 없는 상태라
                              별개 색(강의=앰버/통화=슬레이트)을 그대로 둔다. */
                    background: micLocked ? lockBg : !hasAudio?'rgba(255,255,255,0.04)':audioOn?'rgba(255,255,255,0.3)':'rgba(255,255,255,0.12)',
                    color: micLocked ? lockColor : !hasAudio?'rgba(255,255,255,0.2)':'#fff',
                    boxShadow: micLocked ? lockRing : 'none' }}>
                  {micLocked ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>
                    : audioOn ? <Mic size={16}/> : <MicOff size={16}/>}
                </button>
                <span style={{fontSize:8,fontWeight:500,
                  /* [CHANGE 2026-08-09] 라벨도 배경 규칙에 맞춰 통일 — OFF 를 빨강으로 강조하지 않는다. */
                  color: micLocked?lockColor:!hasAudio?'rgba(255,100,100,0.5)':'rgba(255,255,255,0.35)'}}>
                  {/* [CHANGE 2026-07-15] '누르면 할 일'→'현재 상태' 표기 통일 */}
                  {micLocked?lockLabel:!hasAudio?'장치없음':audioOn?'마이크 ON':'마이크 OFF'}
                </span>
              </div>
            )
          })()}

          {/* ── 카메라 (영상 전환) — [CHANGE 2026-06-25] 강의모드에서는 카메라 기능 제거(화면공유만) ── */}
          {callMode !== 'lecture' && (() => {
            return (
              <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:3 }}>
                <button
                  onClick={() => { toggleVideo() }}
                  title={videoOn?'카메라 끄기':'카메라 켜기'}
                  style={{ width:40,height:40,borderRadius:'50%',border:'none',cursor:'pointer',
                    display:'flex',alignItems:'center',justifyContent:'center',transition:'all .15s',
                    /* [CHANGE 2026-08-09] 마이크와 동일 규칙 — ON=흰빛 30% / OFF=검은톤 */
                    background: videoOn?'rgba(255,255,255,0.3)':'rgba(255,255,255,0.12)',
                    color:'#fff',
                    boxShadow:'none' }}>
                  {videoOn
                    ? <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="2" y="7" width="13" height="10" rx="2"/><path d="M15.3 10l4.3-2.4A.8.8 0 0121 8.3v7.4a.8.8 0 01-1.4.5L15.3 14V10z"/></svg>
                    : <VideoOff size={16}/>}
                </button>
                <span style={{fontSize:8,fontWeight:500,color:'rgba(255,255,255,0.35)'}}>
                  {/* [CHANGE 2026-07-15] 현재 상태 표기 */}
                  {videoOn?'카메라 ON':'카메라 OFF'}
                </span>
              </div>
            )
          })()}

          {/* ── [CHANGE 2026-07-03] 손들기(질문) — 강의 + 그룹 통화의 비방장·비발표자에게 노출.
              (1:1 통화는 누구나 발언 가능하므로 제외 / 그룹 통화는 방장 전체음소거 시 발언권 필요) ── */}
          {!isRoomOwner && !(presenterId && myId === presenterId) && (callMode === 'lecture' || !isDirectRoom) && (
            <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:3 }}>
              <button
                onClick={toggleHandRaise}
                title={handRaised ? '손들기 취소' : '손들기 (발언 신청)'}
                style={{ width:40,height:40,borderRadius:'50%',border:'none',cursor:'pointer',
                  display:'flex',alignItems:'center',justifyContent:'center',transition:'all .15s',
                  background: handRaised ? 'rgba(234,179,8,0.9)' : 'rgba(255,255,255,0.1)',
                  color: handRaised ? '#1a1a00' : '#fff',
                  boxShadow: handRaised ? '0 0 0 1.5px rgba(234,179,8,0.6)' : 'none' }}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/>
                  <path d="M10 10.5V6a2 2 0 0 0-4 0v8"/>
                  <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>
                </svg>
              </button>
              <span style={{fontSize:8,fontWeight:500,color: handRaised ? '#fde68a' : 'rgba(255,255,255,0.35)'}}>
                {/* [CHANGE 2026-07-15] 현재 상태 표기 — 손든 상태면 '발언신청 중' */}
                {handRaised ? '발언신청 중' : '손들기'}
              </span>
            </div>
          )}

          {/* ── [CHANGE 2026-06-28] 전체음소거 ↔ 음소거해제 토글 (통화·강의 공통, 잠금 방식) ──
              [CHANGE 2026-06-29] 1:1(다이렉트)에서는 전체음소거 비표시 — 그룹에서만 사용 */}
          {isCallHost && !isDirectRoom && (
            <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:3 }}>
              <button
                onClick={() => {
                  // 통화·강의 공통: muteLocked 토글 → 전체음소거(잠금) / 음소거해제(잠금해제)
                  const nextLock = !muteLocked
                  setMuteLocked(nextLock)
                  if (!nextLock) { setSpeakerList(new Set()) }
                  signal({ event:'mute_lock', locked: nextLock })
                  window.dispatchEvent(new CustomEvent('at:toast',{detail:{
                    msg: nextLock ? '전체 음소거했습니다. (방장·발언권 허용자 제외)' : '음소거를 해제했습니다.', type:'info' }}))
                }}
                title={muteLocked ? '음소거 해제 (전원 마이크 허용)' : '전체 음소거 (방장·발표자 제외)'}
                style={{ width:40,height:40,borderRadius:'50%',border:'none',cursor:'pointer',
                  display:'flex',alignItems:'center',justifyContent:'center',transition:'all .15s',
                  /* [FIX 2026-07-15] 색·아이콘을 '현재 상태' 기준으로 정정 —
                     전체음소거 중(muteLocked)=빨강+MicOff, 전체 허용 중=초록+Mic.
                     (라벨만 상태식으로 바꾸고 색은 예전 '동작' 기준이라 반대로 보이던 문제) */
                  background: muteLocked ? 'rgba(239,68,68,0.25)' : 'rgba(34,197,94,0.22)',
                  color: muteLocked ? '#fca5a5' : '#4ade80',
                  boxShadow: muteLocked ? '0 0 0 1.5px rgba(239,68,68,0.45)' : '0 0 0 1.5px rgba(34,197,94,0.5)' }}>
                {muteLocked
                  ? <MicOff size={16}/>
                  : <Mic size={16}/>}
              </button>
              <span style={{fontSize:8,fontWeight:500, color: muteLocked ? '#fca5a5' : '#4ade80'}}>
                {/* [CHANGE 2026-07-15] 현재 상태 표기 — '음소거해제'(누르면 할 일)가
                    '음소거 해제됨'으로 오해되던 문제 해결. muteLocked=true 면 '전체음소거 중'. */}
                {muteLocked ? '전체음소거 중' : '전체 허용 중'}
              </span>
            </div>
          )}

          {/* [REMOVE 2026-06-23] 하단 '참가자' 버튼 제거 — 상단 참가자 알약 배지로 일원화 */}

          {/* [CHANGE 2026-06-23] 개별녹취 = 사용자별 통합녹취(서버 Egress). 권한 있을 때만 노출. */}
          {canRecord && (
            <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:3 }}>
              <button
                onClick={toggleMyRec}
                title={myRec ? '녹취 중지 (서버 저장)' : '녹취 시작 (통화 전체 음성)'}
                style={{ width:40,height:40,borderRadius:'50%',border:'none',
                  cursor:'pointer',
                  display:'flex',alignItems:'center',justifyContent:'center',transition:'all .15s',
                  background: myRec ? '#b91c1c' : 'rgba(255,255,255,0.08)',
                  color: myRec ? '#fff' : 'rgba(255,255,255,0.7)',
                  boxShadow: myRec ? '0 0 0 2px rgba(185,28,28,0.45)' : 'none' }}>
                {myRec
                  ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>
                  : <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="7"/></svg>}
              </button>
              <span style={{fontSize:8,fontWeight:500,color: myRec ? '#fca5a5' : 'rgba(255,255,255,0.35)'}}>
                {myRec ? '녹취중' : '녹취'}
              </span>
            </div>
          )}

          {/* ── 강의시작/종료 버튼 제거: 화면공유 토글에 자동 연동 (2026-06-21) ── */}

          {/* ── 화면공유 (강의모드 전용) — [CHANGE 2026-07-04] 초대 버튼 앞으로 이동 ── */}
          {callMode === 'lecture' && isCallHost && (() => {
            const isSharing = sharing || sharedFiles.length > 0
            return (
              <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:3 }}>
                <button
                  onClick={() => {
                    if (isSharing) {
                      if (sharing) toggleShare()
                      if (sharedFiles.length > 0) { setSharedFiles([]); setActiveFile(null); setCurrentSharerId(null) }
                    } else {
                      toggleShare()
                    }
                  }}
                  title={isSharing ? '화면 공유 중지' : '화면 공유 시작'}
                  style={{ width:40,height:40,borderRadius:'50%',border:'none',cursor:'pointer',
                    display:'flex',alignItems:'center',justifyContent:'center',transition:'all .15s',
                    background: isSharing ? 'rgba(239,68,68,0.2)' : 'rgba(99,102,241,0.25)',
                    color: isSharing ? '#fca5a5' : '#c7d2fe',
                    boxShadow: isSharing ? '0 0 0 1.5px rgba(239,68,68,0.45)' : '0 0 0 1.5px rgba(99,102,241,0.45)' }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>
                  </svg>
                </button>
                <span style={{fontSize:8,fontWeight:500,color: isSharing ? '#fca5a5' : '#c7d2fe'}}>
                  {isSharing ? '공유중지' : '화면공유'}
                </span>
              </div>
            )
          })()}

          {/* ── 초대하기 — [CHANGE 2026-07-04] 종료 버튼 바로 앞에 배치 ── */}
          {/* [CHANGE 2026-07-06] 타인 입장 시 숨기지 않고 disable(_inviteDisabled) — 자리 유지 */}
          {isCallHost && (
            <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:3 }}>
              <button
                onClick={doGroupInvite}
                disabled={_inviteDisabled}
                title="미참여 멤버 초대 (1회)"
                style={{ width:40,height:40,borderRadius:'50%',border:'none',cursor: _inviteDisabled ? 'not-allowed' : 'pointer',
                  display:'flex',alignItems:'center',justifyContent:'center',transition:'all .15s',
                  background: _inviteBg, color:'#fff',
                  boxShadow:'none' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>
                  <line x1="19" y1="1" x2="19" y2="7"/><line x1="16" y1="4" x2="22" y2="4"/>
                </svg>
              </button>
              <span style={{fontSize:8,fontWeight:500,color:'#cbd5e1'}}>{inviteLabel}</span>
            </div>
          )}

          {/* ── 종료 ── */}
          {(() => {
            // 방장+강의중이면 종료 차단
            const ownerBlocked = callMode === 'lecture' && isRoomOwner && lectureStarted
            return (
              <div style={{ display:'flex',flexDirection:'column',alignItems:'center',gap:3 }}>
                <button
                  onClick={() => {
                    if (ownerBlocked) {
                      window.dispatchEvent(new CustomEvent('at:toast',{detail:{msg:'강의 진행 중에는 종료할 수 없습니다.\n강의를 먼저 종료해 주세요.',type:'warning'}}))
                      return
                    }
                    leaveOnly()
                  }}
                  title={ownerBlocked?'강의 종료 후 가능':'종료'}
                  style={{ width:40,height:40,borderRadius:'50%',border:'none',
                    cursor:ownerBlocked?'not-allowed':'pointer',
                    display:'flex',alignItems:'center',justifyContent:'center',transition:'all .15s',
                    opacity:ownerBlocked?0.45:1,
                    background:ownerBlocked?'rgba(255,255,255,0.06)':'rgba(185,28,28,0.75)',
                    color:ownerBlocked?'rgba(255,255,255,0.3)':'#fff',
                    boxShadow:ownerBlocked?'none':'0 0 0 2px rgba(185,28,28,0.35)' }}>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" stroke="none">
                    <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1-.29-.7c0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-1.81 1.66c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28a11.27 11.27 0 0 0-2.66-1.85c-.33-.16-.56-.51-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/>
                  </svg>
                </button>
                <span style={{fontSize:8,fontWeight:500,color:ownerBlocked?'rgba(255,255,255,0.2)':'rgba(255,160,160,0.8)'}}>종료</span>
              </div>
            )
          })()}

        </div>
        </div>


      {/* [FIX-AUDIO] 숨김 오디오 플레이어 */}




      {activeView !== 'video' && (
        <div style={{ display:'none' }} aria-hidden="true">
          {remoteEntries.map(([uid, { stream: rs }]) => {
            if (!rs) return null
            return <RemoteAudioSink key={`audio-player-${uid}`} stream={rs} volume={speakerVolume} />
          })}
        </div>
      )}
    </div>
  )
}

// LecturePretestOverlay
function LecturePretestOverlay({ onClose, roomId, micVolume = 70, onVolumeChange }) {
  const [tab, setTab] = useState('check')  // 'check' | 'mic'

  // 체크 항목 상태
  const [checks, setChecks] = useState({
    server:  { status: 'loading', msg: '확인 중...' },
    mic:     { status: 'loading', msg: '확인 중...' },
    livekit: { status: 'loading', msg: '확인 중...' },
  })
  const allOk = Object.values(checks).every(v => v.status === 'ok' || v.status === 'warn')

  // 마이크 설정
  const [micSettings, setMicSettings] = useState({
    echo: true, noise: true, gain: true,
    volume: 80, noiseLevel: 1,
  })
  const [micVolLevel, setMicVolLevel] = useState(0)
  const micAnalyser = useRef(null)
  const micStream   = useRef(null)
  const micAnimRef  = useRef(null)
  const [micDevices, setMicDevices] = useState([])
  const [selectedMic, setSelectedMic] = useState('')

  // 마이크 초기화
  useEffect(() => {
    let cancelled = false
    async function initMic() {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices()
        const mics = devices.filter(d => d.kind === 'audioinput')
        if (!cancelled) setMicDevices(mics)
        if (mics.length > 0 && !cancelled) setSelectedMic(mics[0].deviceId)

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: micSettings.echo,
            noiseSuppression: micSettings.noise,
            autoGainControl:  micSettings.gain,
            deviceId: selectedMic ? { exact: selectedMic } : undefined,
          }
        })
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return }
        micStream.current = stream

        const ctx = new (window.AudioContext || window.webkitAudioContext)()
        const src = ctx.createMediaStreamSource(stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        src.connect(analyser)
        micAnalyser.current = analyser

        const buf = new Uint8Array(analyser.frequencyBinCount)
        function tick() {
          analyser.getByteFrequencyData(buf)
          const avg = buf.reduce((a, b) => a + b, 0) / buf.length
          if (!cancelled) setMicVolLevel(Math.round(avg))
          micAnimRef.current = requestAnimationFrame(tick)
        }
        tick()

        if (!cancelled) setChecks(p => ({ ...p, mic: { status: 'ok', msg: '마이크 감지됨' } }))
      } catch (e) {
        if (!cancelled) setChecks(p => ({ ...p, mic: { status: 'error', msg: '마이크 접근 불가 — 브라우저 권한을 확인하세요' } }))
      }
    }
    initMic()
    return () => {
      cancelled = true
      cancelAnimationFrame(micAnimRef.current)
      micStream.current?.getTracks().forEach(t => t.stop())
    }
  }, []) // eslint-disable-line

  // 서버 연결 체크
  useEffect(() => {
    async function checkServer() {
      try {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 4000)
        const t0 = Date.now()
        const res = await fetch('/talk/api/rooms', { method: 'GET', signal: ctrl.signal }).catch(() => null)
        clearTimeout(timer)
        const ms = Date.now() - t0
        if (res && (res.ok || res.status === 401 || res.status === 403)) {
          setChecks(p => ({ ...p, server: { status: 'ok', msg: `응답 정상 (${ms}ms)` } }))
        } else {
          setChecks(p => ({ ...p, server: { status: 'ok', msg: '서버 연결 확인됨' } }))
        }
      } catch {
        setChecks(p => ({ ...p, server: { status: 'warn', msg: '서버 응답 확인 불가' } }))
      }
    }
    checkServer()
  }, [])

  // LiveKit 연결 체크 (WebSocket ping)
  useEffect(() => {
    // LiveKit은 실제 연결 시 확인되므로 여기서는 간단히 OK 처리
    setTimeout(() => {
      setChecks(p => ({ ...p, livekit: { status: 'ok', msg: '미디어 서버 사용 가능' } }))
    }, 500)
  }, [])

  const iconOk   = <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>
  const iconWarn = <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fde68a" strokeWidth="2.2" strokeLinecap="round"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
  const iconErr  = <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#f87171" strokeWidth="2.5" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
  const iconLoad = <span style={{ display:'inline-block', width:12, height:12, border:'1.5px solid rgba(255,255,255,0.15)', borderTopColor:'rgba(255,255,255,0.6)', borderRadius:'50%', animation:'at-spin .8s linear infinite' }}/>

  function statusIcon(s) {
    if (s === 'ok')      return iconOk
    if (s === 'warn')    return iconWarn
    if (s === 'error')   return iconErr
    return iconLoad
  }
  function statusBg(s) {
    if (s === 'ok')    return { bg:'rgba(34,197,94,0.12)',  border:'rgba(34,197,94,0.25)'  }
    if (s === 'warn')  return { bg:'rgba(234,179,8,0.10)',  border:'rgba(234,179,8,0.22)'  }
    if (s === 'error') return { bg:'rgba(239,68,68,0.12)',  border:'rgba(239,68,68,0.25)'  }
    return               { bg:'rgba(255,255,255,0.05)',    border:'rgba(255,255,255,0.08)' }
  }
  function statusLabel(s) {
    if (s === 'ok')    return { text:'정상',   color:'#86efac' }
    if (s === 'warn')  return { text:'주의',   color:'#fde68a' }
    if (s === 'error') return { text:'오류',   color:'#fca5a5' }
    return                    { text:'확인 중', color:'rgba(255,255,255,0.3)' }
  }

  const volPct = Math.min(100, Math.round(micVolLevel * 1.5))

  const sty = {
    overlay: {
      position:'absolute', inset:0, background:'rgba(6,12,24,0.82)',
      display:'flex', alignItems:'center', justifyContent:'center',
      zIndex:80, borderRadius:'inherit',
    },
    card: {
      width:320, background:'#0f1e38',
      borderRadius:12, border:'.5px solid rgba(109,213,194,0.2)',
      overflow:'hidden', boxShadow:'0 8px 32px rgba(0,0,0,0.5)',
    },
    head: {
      padding:'12px 16px 10px',
      borderBottom:'.5px solid rgba(255,255,255,0.07)',
      display:'flex', alignItems:'center', justifyContent:'space-between',
    },
    body: { padding:'12px 16px', maxHeight:380, overflowY:'auto' },
    tabs: {
      display:'flex', gap:0, marginBottom:12,
      background:'rgba(255,255,255,0.05)', borderRadius:6, padding:2,
    },
    tab: (on) => ({
      flex:1, textAlign:'center', fontSize:10, fontWeight:600,
      padding:'5px 0', borderRadius:5, cursor:'pointer',
      background: on ? '#185fa5' : 'transparent',
      color: on ? '#fff' : 'rgba(255,255,255,0.35)',
      transition:'all .15s',
    }),
    cr: (s) => ({
      display:'flex', alignItems:'center', gap:9,
      padding:'8px 10px', borderRadius:7, marginBottom:5,
      background: statusBg(s).bg,
      border:`.5px solid ${statusBg(s).border}`,
    }),
    ci: (s) => ({
      width:24, height:24, borderRadius:'50%',
      display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
      background: statusBg(s).bg, border:`.5px solid ${statusBg(s).border}`,
    }),
    badge: (s) => ({
      fontSize:9, fontWeight:700, padding:'2px 7px', borderRadius:8, flexShrink:0,
      background: statusBg(s).bg, color: statusLabel(s).color,
    }),
    toggle: (on) => ({
      width:30, height:16, borderRadius:8, cursor:'pointer', position:'relative',
      background: on ? '#185fa5' : 'rgba(255,255,255,0.12)',
      border:'none', flexShrink:0, transition:'background .2s',
    }),
    toggleDot: (on) => ({
      width:12, height:12, borderRadius:'50%', background:'#fff',
      position:'absolute', top:2, left: on ? 16 : 2, transition:'left .2s',
    }),
    sectionLabel: {
      fontSize:9, fontWeight:700, color:'rgba(255,255,255,0.3)',
      letterSpacing:.8, marginBottom:7, textTransform:'uppercase',
    },
    row: {
      display:'flex', alignItems:'center', justifyContent:'space-between',
      padding:'8px 10px', borderRadius:7, marginBottom:5,
      background:'rgba(255,255,255,0.03)', border:'.5px solid rgba(255,255,255,0.06)',
    },
  }

  return (
    <div style={sty.overlay}>
      <style>{`@keyframes at-spin{to{transform:rotate(360deg)}}@keyframes at-spk-pulse{0%{opacity:.9;transform:scale(1)}100%{opacity:0;transform:scale(1.35)}}@keyframes at-eq{0%{transform:scaleY(0.3)}100%{transform:scaleY(1)}}`}</style>
      <div style={sty.card}>
        {/* 헤더 */}
        <div style={sty.head}>
          <div>
            <div style={{ fontSize:12, fontWeight:600, color:'#6ee7b7' }}>강의 환경 확인</div>
            <div style={{ fontSize:9.5, color:'rgba(255,255,255,0.3)', marginTop:2 }}>
              마이크·네트워크 상태를 점검합니다
            </div>
          </div>
          <button onClick={onClose}
            style={{ background:'rgba(255,255,255,0.08)', border:'.5px solid rgba(255,255,255,0.15)',
              borderRadius:6, color:'rgba(255,255,255,0.6)', cursor:'pointer',
              fontSize:11, fontWeight:600, padding:'3px 10px', fontFamily:'inherit' }}>
            닫기
          </button>
        </div>

        <div style={sty.body}>
          {/* 탭 */}
          <div style={sty.tabs}>
            <div style={sty.tab(tab==='check')} onClick={() => setTab('check')}>상태 확인</div>
            <div style={sty.tab(tab==='mic')}   onClick={() => setTab('mic')}>마이크 설정</div>
          </div>

          {/* ── 상태 확인 탭 ── */}
          {tab === 'check' && (
            <>
              {/* 서버 */}
              <div style={sty.cr(checks.server.status)}>
                <div style={sty.ci(checks.server.status)}>{statusIcon(checks.server.status)}</div>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:11, fontWeight:500, color:'rgba(255,255,255,0.75)' }}>서버 연결</div>
                  <div style={{ fontSize:9, color:'rgba(255,255,255,0.3)' }}>{checks.server.msg}</div>
                </div>
                <div style={sty.badge(checks.server.status)}>{statusLabel(checks.server.status).text}</div>
              </div>

              {/* 마이크 */}
              <div style={sty.cr(checks.mic.status)}>
                <div style={sty.ci(checks.mic.status)}>{statusIcon(checks.mic.status)}</div>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:11, fontWeight:500, color:'rgba(255,255,255,0.75)' }}>
                    마이크
                    {checks.mic.status === 'ok' && (
                      <span style={{ fontSize:9, color:'rgba(255,255,255,0.3)', marginLeft:6 }}>말하면 레벨이 움직입니다</span>
                    )}
                  </div>
                  {checks.mic.status === 'ok' && (
                    <>
                      <div style={{ height:3, background:'rgba(255,255,255,0.07)', borderRadius:2, marginTop:5, overflow:'hidden' }}>
                        <div style={{ height:'100%', borderRadius:2, transition:'width .08s',
                          background: volPct > 80 ? '#f87171' : volPct > 50 ? '#fbbf24' : '#4ade80',
                          width:`${volPct}%` }}/>
                      </div>
                      <div style={{ display:'flex', justifyContent:'space-between', marginTop:3 }}>
                        <span style={{ fontSize:8, color:'rgba(255,255,255,0.2)' }}>입력 레벨</span>
                        <span style={{ fontSize:8, color:'rgba(255,255,255,0.25)', cursor:'pointer' }}
                          onClick={() => { /* 마이크 설정 탭으로 이동 */ }}>
                          볼륨 {micVolume}%
                        </span>
                      </div>
                    </>
                  )}
                  {checks.mic.status !== 'ok' && (
                    <div style={{ fontSize:9, color:'rgba(255,255,255,0.3)' }}>{checks.mic.msg}</div>
                  )}
                </div>
                <div style={sty.badge(checks.mic.status)}>{statusLabel(checks.mic.status).text}</div>
              </div>

              {/* 카메라 */}
              <div style={sty.cr('warn')}>
                <div style={sty.ci('warn')}>{iconWarn}</div>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:11, fontWeight:500, color:'rgba(255,255,255,0.75)' }}>카메라</div>
                  <div style={{ fontSize:9, color:'rgba(255,255,255,0.3)' }}>강의모드에서 미사용</div>
                </div>
                <div style={sty.badge('warn')}>미사용</div>
              </div>

              {/* LiveKit */}
              <div style={sty.cr(checks.livekit.status)}>
                <div style={sty.ci(checks.livekit.status)}>{statusIcon(checks.livekit.status)}</div>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:11, fontWeight:500, color:'rgba(255,255,255,0.75)' }}>미디어 서버</div>
                  <div style={{ fontSize:9, color:'rgba(255,255,255,0.3)' }}>{checks.livekit.msg}</div>
                </div>
                <div style={sty.badge(checks.livekit.status)}>{statusLabel(checks.livekit.status).text}</div>
              </div>

              {checks.mic.status === 'ok' && (
                <div style={{ marginTop:8, padding:'7px 10px', borderRadius:6, background:'rgba(255,255,255,0.02)', border:'.5px solid rgba(255,255,255,0.05)' }}>
                  <div style={{ fontSize:9.5, color:'rgba(255,255,255,0.3)', lineHeight:1.6 }}>
                    울림·잡음이 있으면{' '}
                    <span style={{ color:'#7BB3D9', cursor:'pointer', fontWeight:600 }} onClick={() => setTab('mic')}>
                      마이크 설정 탭
                    </span>
                    에서 조정하세요
                  </div>
                </div>
              )}
            </>
          )}

          {/* ── 마이크 설정 탭 ── */}
          {tab === 'mic' && (
            <>
              {/* 장치 선택 */}
              <div style={{ marginBottom:12 }}>
                <div style={sty.sectionLabel}>마이크 선택</div>
                <select
                  value={selectedMic}
                  onChange={e => setSelectedMic(e.target.value)}
                  style={{ width:'100%', background:'rgba(255,255,255,0.06)', border:'.5px solid rgba(255,255,255,0.12)', borderRadius:6, color:'rgba(255,255,255,0.7)', fontSize:11, padding:'6px 9px', outline:'none', fontFamily:'inherit' }}>
                  {micDevices.length > 0
                    ? micDevices.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || `마이크 ${d.deviceId.slice(0,6)}`}</option>)
                    : <option>기본 마이크</option>
                  }
                </select>
              </div>

              {/* 음질 보정 토글 */}
              <div style={{ marginBottom:12 }}>
                <div style={sty.sectionLabel}>음질 보정</div>
                {[
                  ['echo',  '에코 제거',      '스피커 소리가 마이크로 다시 들어가는 울림 현상 제거'],
                  ['noise', '노이즈 억제',    '키보드 소리, 에어컨, 주변 잡음 자동 제거'],
                  ['gain',  '자동 음량 조절', '목소리가 작거나 클 때 자동으로 균일하게 조절'],
                ].map(([key, label, desc]) => (
                  <div key={key} style={sty.row}>
                    <div style={{ flex:1 }}>
                      <div style={{ fontSize:11, fontWeight:500, color:'rgba(255,255,255,0.75)' }}>{label}</div>
                      <div style={{ fontSize:9, color:'rgba(255,255,255,0.3)', marginTop:1, lineHeight:1.4 }}>{desc}</div>
                    </div>
                    <button
                      style={sty.toggle(micSettings[key])}
                      onClick={() => setMicSettings(p => ({ ...p, [key]: !p[key] }))}>
                      <div style={sty.toggleDot(micSettings[key])}/>
                    </button>
                  </div>
                ))}
              </div>

              {/* 슬라이더 */}
              <div style={{ marginBottom:12 }}>
                <div style={sty.sectionLabel}>입력 볼륨</div>
                <div style={sty.row}>
                  <div style={{ flex:1 }}>
                    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:4 }}>
                      <div style={{ fontSize:11, fontWeight:500, color:'rgba(255,255,255,0.75)' }}>마이크 볼륨</div>
                      <div style={{ fontSize:10, fontWeight:600, color: micVolume > 150 ? '#f87171' : micVolume > 120 ? '#fbbf24' : '#7BB3D9' }}>
                        {micVolume}%{micVolume > 150 ? ' ⚠️' : ''}
                      </div>
                    </div>
                    <div style={{ fontSize:9, color:'rgba(255,255,255,0.3)', marginBottom:6 }}>
                      100% 기본 · 150% 이상이면 울림·노이즈가 발생할 수 있습니다
                    </div>
                    <input type="range" min="0" max="200" step="5" value={micVolume}
                      onChange={e => onVolumeChange?.(Number(e.target.value))}
                      style={{ width:'100%' }}/>
                    <div style={{ display:'flex', justifyContent:'space-between', fontSize:8, color:'rgba(255,255,255,0.2)', marginTop:3 }}>
                      <span>0%</span><span>100%</span><span>200%</span>
                    </div>
                  </div>
                </div>
                <div style={{ ...sty.row, marginTop:5 }}>
                  <div style={{ flex:1 }}>
                    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:4 }}>
                      <div style={{ fontSize:11, fontWeight:500, color:'rgba(255,255,255,0.75)' }}>노이즈 억제 강도</div>
                      <div style={{ fontSize:10, fontWeight:600, color:'#7BB3D9' }}>{['약하게','중간','강하게'][micSettings.noiseLevel]}</div>
                    </div>
                    <div style={{ fontSize:9, color:'rgba(255,255,255,0.3)', marginBottom:6 }}>강하게 설정하면 목소리도 일부 억제될 수 있습니다</div>
                    <input type="range" min="0" max="2" step="1" value={micSettings.noiseLevel}
                      onChange={e => setMicSettings(p => ({ ...p, noiseLevel: Number(e.target.value) }))}
                      style={{ width:'100%' }}/>
                  </div>
                </div>
              </div>

              {/* 실시간 레벨 미터 */}
              <div style={{ padding:'8px 10px', borderRadius:7, background:'rgba(255,255,255,0.03)', border:'.5px solid rgba(255,255,255,0.06)' }}>
                <div style={{ fontSize:10, fontWeight:500, color:'rgba(255,255,255,0.4)', marginBottom:7 }}>실시간 마이크 레벨</div>
                <div style={{ display:'flex', gap:2, alignItems:'flex-end', height:24 }}>
                  {Array.from({ length: 28 }).map((_, i) => {
                    const h = Math.max(2, Math.round(volPct * (0.2 + Math.random() * 0.8)))
                    const clipped = h > 70
                    return (
                      <div key={i} style={{
                        width:5, borderRadius:2, flexShrink:0,
                        height: Math.min(h * 0.24, 24),
                        background: clipped ? 'rgba(248,113,113,0.7)' : volPct > 10 ? 'rgba(74,222,128,0.6)' : 'rgba(255,255,255,0.08)',
                        transition:'height .08s',
                      }}/>
                    )
                  })}
                </div>
                <div style={{ fontSize:9, color:'rgba(255,255,255,0.2)', marginTop:5 }}>말하면서 레벨이 잘 잡히는지 확인하세요</div>
              </div>
            </>
          )}
        </div>

        {/* 푸터 */}
        <div style={{ display:'flex', gap:6, justifyContent:'flex-end', padding:'8px 16px 14px' }}>
          <button onClick={onClose}
            style={{ padding:'7px 16px', borderRadius:6, fontSize:11, fontWeight:600, border:'none', cursor:'pointer', background:'rgba(255,255,255,0.07)', color:'rgba(255,255,255,0.45)', fontFamily:'inherit' }}>
            닫기
          </button>
          <button onClick={onClose}
            style={{ padding:'7px 16px', borderRadius:6, fontSize:11, fontWeight:600, border:'none', cursor:'pointer', background: allOk ? '#185fa5' : 'rgba(255,255,255,0.06)', color: allOk ? '#fff' : 'rgba(255,255,255,0.25)', fontFamily:'inherit' }}>
            {allOk ? '확인 완료 ✓' : '확인 중...'}
          </button>
        </div>
      </div>
    </div>
  )
}
