// 경로: client/src/components/modals/BlockListTab.jsx
// [FEATURE] 차단 목록 관리 — 차단된 사용자 조회 + 차단 해제

import { useState, useEffect } from 'react'
import ConfirmDialog from '../ui/ConfirmDialog'
import { ShieldOff, RefreshCw, Check, AlertTriangle } from 'lucide-react'
import { blockAPI } from '../../api'
import useStore from '../../store/useStore'

const fmtDate = (iso) => {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('ko-KR',
    { year:'numeric', month:'2-digit', day:'2-digit' }
  ).replace(/\. /g, '.').replace(/\.$/, '')
}

export default function BlockListTab() {
  const [confirmState, setConfirmState] = useState(null)
  const [list,    setList]    = useState([])
  const [loading, setLoading] = useState(true)
  const [alert,   setAlert]   = useState({ type:'', text:'' })
  const [busy,    setBusy]    = useState(null)   // 해제 중인 userId

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true)
    try { setList(await blockAPI.list()) }
    catch (e) { setAlert({ type:'error', text:'차단 목록을 불러오지 못했습니다' }) }
    finally { setLoading(false) }
  }

  function handleUnblock(userId, name) {
    setConfirmState({
      message: `${name}님의 차단을 해제하시겠습니까?`,
      confirmLabel: '해제',
      onConfirm: async () => {
        setBusy(userId)
        try {
          await blockAPI.unblock(userId)
          setAlert({ type:'success', text:`${name}님 차단이 해제되었습니다` })
          useStore.setState(s => ({
            rooms: (s.rooms||[]).map(r => {
              const memberId = (r.members||[]).find(m => String(m) === String(userId))
              return memberId ? { ...r, status: undefined } : r
            }),
          }))
          await load()
        } catch (e) {
          setAlert({ type:'error', text: e.message || '차단 해제 실패' })
        } finally { setBusy(null) }
      },
    })
  }

  return (
    <>
    <div style={{ display:'flex', flexDirection:'column', gap:14 }}>

      {/* 알림 */}
      {alert.text && (
        <div style={{ display:'flex', alignItems:'center', gap:8, padding:'9px 12px',
          borderRadius:9, fontSize:12,
          background: alert.type==='success' ? 'rgba(30,125,74,0.08)' : 'rgba(220,38,38,0.07)',
          border: `0.5px solid ${alert.type==='success' ? 'rgba(30,125,74,0.25)' : 'rgba(220,38,38,0.20)'}`,
          color: alert.type==='success' ? '#1e7d4a' : '#dc2626' }}>
          {alert.type==='success' ? <Check size={13}/> : <AlertTriangle size={13}/>}
          {alert.text}
        </div>
      )}

      {/* 안내 */}
      <div style={{ display:'flex', alignItems:'flex-start', gap:8, padding:'9px 12px',
        borderRadius:9, background:'rgba(220,38,38,0.05)', border:'0.5px solid rgba(220,38,38,0.15)' }}>
        <ShieldOff size={13} style={{ color:'#dc2626', flexShrink:0, marginTop:1 }} />
        <p style={{ fontSize:11, color:'#5a6a7a', margin:0, lineHeight:1.6 }}>
          차단한 사용자는 1:1 채팅을 시작할 수 없으며, 기존 채팅방에 시스템 메시지가 표시됩니다.
        </p>
      </div>

      {/* 목록 헤더 */}
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
        <div style={{ fontSize:11, fontWeight:600, color:'#8d9baa',
          textTransform:'uppercase', letterSpacing:'0.05em' }}>
          차단된 사용자
          <span style={{ marginLeft:6, background:'rgba(220,38,38,0.10)', color:'#dc2626',
            fontSize:9, fontWeight:700, padding:'1px 6px', borderRadius:10 }}>{list.length}명</span>
        </div>
        <button onClick={load} disabled={loading}
          style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'#8d9baa',
            background:'none', border:'none', cursor:'pointer', padding:'2px 4px' }}>
          <RefreshCw size={12} style={{ animation: loading?'spin 1s linear infinite':'' }} />
          새로고침
        </button>
      </div>

      {/* 목록 */}
      {loading ? (
        <div style={{ textAlign:'center', padding:32, color:'#9aabb8', fontSize:13 }}>
          <RefreshCw size={16} style={{ animation:'spin 1s linear infinite', marginBottom:8, display:'block', margin:'0 auto 8px' }} />
          불러오는 중...
        </div>
      ) : list.length === 0 ? (
        <div style={{ textAlign:'center', padding:32, color:'#9aabb8' }}>
          <ShieldOff size={28} style={{ display:'block', margin:'0 auto 10px', opacity:0.4 }} />
          <div style={{ fontSize:13 }}>차단된 사용자가 없습니다</div>
        </div>
      ) : (
        <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
          {list.map(u => (
            <div key={u.blocked_id} style={{ display:'flex', alignItems:'center', gap:10,
              padding:'10px 12px', borderRadius:9, border:'0.5px solid #dce1e8',
              background:'#fff' }}>
              {/* 아바타 */}
              {u.avatar_base64 ? (
                <img src={u.avatar_base64} alt="" style={{ width:34, height:34, borderRadius:'50%', objectFit:'cover', flexShrink:0 }} />
              ) : (
                <div style={{ width:34, height:34, borderRadius:'50%', flexShrink:0,
                  background:'rgba(220,38,38,0.10)', color:'#dc2626',
                  display:'flex', alignItems:'center', justifyContent:'center',
                  fontSize:13, fontWeight:600 }}>
                  {(u.username||'?').charAt(0)}
                </div>
              )}
              {/* 정보 — overflow hidden으로 개행 방지 */}
              <div style={{ flex:1, minWidth:0, overflow:'hidden' }}>
                <div style={{ fontSize:13, fontWeight:500, color:'#1a2433',
                  overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {u.username}
                </div>
                <div style={{ fontSize:11, color:'#8d9baa',
                  overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {u.tenant_name}{u.created_at ? ` · 차단일 ${fmtDate(u.created_at)}` : ''}
                </div>
              </div>
              {/* 차단 해제 버튼 */}
              <button onClick={() => handleUnblock(u.blocked_id, u.username)}
                disabled={busy === u.blocked_id}
                style={{ flexShrink:0, display:'flex', alignItems:'center', gap:4,
                  fontSize:11, fontWeight:600, padding:'5px 10px', borderRadius:7,
                  border:'0.5px solid rgba(36,85,164,0.25)', whiteSpace:'nowrap',
                  background:'rgba(36,85,164,0.07)', color:'#2455a4',
                  cursor: busy===u.blocked_id ? 'not-allowed' : 'pointer',
                  opacity: busy===u.blocked_id ? 0.6 : 1 }}>
                {busy===u.blocked_id ? <RefreshCw size={11} style={{ animation:'spin 1s linear infinite' }}/> : <ShieldOff size={11}/>}
                차단 해제
              </button>
            </div>
          ))}
        </div>
      )}

      <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
    </div>
      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </>
  )
}