// 경로: client/src/pages/RoomJoinPage.jsx
// 기능: 방 링크(/talk/room/{roomId}) 진입 시, is_joinable=TRUE 인 방에 로그인 회원을
//   자동 입장(멤버 추가)시키고 채팅방으로 이동한다. (member-only — PrivateRoute 안에서 사용)
//   서버: POST /api/rooms/:roomId/self-join → { ok:true, roomId } / 403(비공개)

import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import useStore from '../store/useStore'

const API = (path) => `/talk/api${path}`

export default function RoomJoinPage() {
  const { roomId }  = useParams()
  const authToken   = useStore(s => s.token)
  const [status, setStatus] = useState('joining')   // joining | error
  const [msg, setMsg]       = useState('')

  useEffect(() => {
    if (!roomId) return
    let cancelled = false
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 12000)
    ;(async () => {
      try {
        if (authToken) {
          // 로그인 회원 → 멤버 self-join
          const r = await fetch(API(`/rooms/${roomId}/self-join`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
            signal: ctrl.signal,
          })
          const data = await r.json().catch(() => ({}))
          if (cancelled) return
          if (r.ok && data?.ok) { window.location.replace(`/talk/chat?openRoom=${data.roomId || roomId}`); return }
          setStatus('error')
          setMsg(data?.error
               || (r.status === 403 ? '이 방은 링크 입장이 허용되지 않았습니다.'
                 : r.status === 404 ? '방을 찾을 수 없습니다.' : '입장에 실패했습니다.'))
          return
        }
        // 비로그인 → 게스트 입장 시도(방이 게스트 허용 시 토큰 발급 → InvitePage 로 이동)
        const r = await fetch(API(`/rooms/${roomId}/guest-entry`), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
        })
        const data = await r.json().catch(() => ({}))
        if (cancelled) return
        if (r.ok && data?.token) { window.location.replace(`/talk/invite/${data.token}`); return }
        // 게스트 불가 → 로그인 유도(회원 self-join 경로)
        setStatus('error')
        setMsg(data?.error || '이 방은 링크 입장이 허용되지 않았습니다.')
      } catch {
        if (!cancelled) { setStatus('error'); setMsg('입장에 실패했습니다. 잠시 후 다시 시도해 주세요.') }
      } finally {
        clearTimeout(timer)
      }
    })()
    return () => { cancelled = true; clearTimeout(timer); ctrl.abort() }
  }, [roomId, authToken])

  return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center',
      background:'#f4f5f7', fontFamily:'inherit' }}>
      <div style={{ textAlign:'center', padding:28 }}>
        {status === 'joining' ? (
          <>
            <div style={{ width:26, height:26, margin:'0 auto 14px', border:'3px solid #cbd5e1',
              borderTopColor:'#2455a4', borderRadius:'50%', animation:'rjspin 0.8s linear infinite' }} />
            <div style={{ fontSize:13, color:'#64748b' }}>입장하는 중…</div>
            <style>{'@keyframes rjspin{to{transform:rotate(360deg)}}'}</style>
          </>
        ) : (
          <>
            <div style={{ fontSize:14, color:'#334155', lineHeight:1.6, marginBottom:18 }}>{msg}</div>
            <button onClick={() => window.location.replace('/talk/chat')}
              style={{ padding:'8px 18px', background:'#2455a4', color:'#fff', border:'none',
                borderRadius:8, fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
              홈으로
            </button>
          </>
        )}
      </div>
    </div>
  )
}
