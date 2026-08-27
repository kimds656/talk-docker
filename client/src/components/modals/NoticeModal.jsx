// 경로: client/src/components/modals/NoticeModal.jsx
// [FIX 2026-05-21] fullPage 모드: 좌측 목록 + 우측 상세 (주소록 방식)

import ConfirmDialog from '../ui/ConfirmDialog'
import { useState, useEffect } from 'react'
import { Megaphone, PenLine, Trash2, ChevronLeft, Loader, AlertCircle } from 'lucide-react'
import http from '../../api'
import useStore from '../../store/useStore'

function fmtSmart(dt) {
  if (!dt) return ''
  const d = new Date(dt)
  if (isNaN(d.getTime())) return ''
  const now = new Date()
  const isToday = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate()
  if (isToday) {
    const h = d.getHours(), m = String(d.getMinutes()).padStart(2,'0')
    const ampm = h < 12 ? '오전' : '오후'
    const h12 = h % 12 || 12
    return `${ampm} ${h12}:${m}`
  }
  const yy = String(d.getFullYear()).slice(2)
  const mm = String(d.getMonth()+1).padStart(2,'0')
  const dd = String(d.getDate()).padStart(2,'0')
  return `${yy}.${mm}.${dd}`
}
function fmtDate(dt) { return fmtSmart(dt) }

function Av({ name, size = 24 }) {
  const colors = ['#C0DD97','#9FE1CB','#F0997B','#B5D4F4','#D6C7F0','#F5C4B3']
  const ci = (name || '').charCodeAt(0) % colors.length
  return (
    <div style={{ width:size, height:size, borderRadius:'50%', background:colors[ci],
      display:'flex', alignItems:'center', justifyContent:'center',
      fontSize:size*0.38, fontWeight:700, color:'#1a1d2e', flexShrink:0, userSelect:'none' }}>
      {(name||'?').slice(0,1).toUpperCase()}
    </div>
  )
}

const FROW = { borderBottom:'0.5px solid var(--border-s)', display:'flex', alignItems:'flex-start', padding:'10px 18px', gap:12, flexShrink:0, minHeight:44 }
const FLBL = { fontSize:12.5, color:'var(--text-3)', width:60, flexShrink:0, fontWeight:500, paddingTop:3 }

export default function NoticeModal({ onClose, fullPage = false, openId = null }) {
  const [confirmState, setConfirmState] = useState(null)
  const { user } = useStore()
  const isAdmin  = user?.isAdmin
  const [notices,  setNotices]  = useState([])
  const [loading,  setLoading]  = useState(true)
  const [error,    setError]    = useState(null)
  const [selected, setSelected] = useState(null)
  const [writing,  setWriting]  = useState(false)
  const [form,     setForm]     = useState({ title:'', content:'' })
  const [saving,   setSaving]   = useState(false)
  const [tab,      setTab]      = useState('all')

  const load = async () => {
    try {
      setLoading(true)
      const data = await http.get('/notices')
      setNotices(Array.isArray(data) ? data : [])
    } catch { setNotices([]); setError('불러오기 실패') }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  // at:notice:write 이벤트 → 작성 모드 전환 (사이드바 작성 버튼)
  useEffect(() => {
    const h = () => setWriting(true)
    window.addEventListener('at:notice:write', h)
    return () => window.removeEventListener('at:notice:write', h)
  }, [])

  // openId prop 변경 시 해당 공지 자동 선택
  // [FIX 2026-06-23] openId가 null→id로 변경되면 즉시 선택 시도.
  //   notices가 아직 빈 배열이면 load 완료 후 notices 변경으로 재실행됨.
  //   notices에 해당 id가 없으면 서버에서 개별 조회해 선택.
  useEffect(() => {
    if (!openId) return
    if (notices.length === 0) return  // notices 로드 완료 후 재실행됨
    const target = notices.find(n => String(n.id) === String(openId))
    if (target) {
      setSelected(target)
      setWriting(false)
    } else {
      // 목록에 없는 경우(예: 필터링 중) 서버에서 직접 조회
      http.get('/notices').then(data => {
        if (!Array.isArray(data)) return
        setNotices(data)
        const t = data.find(n => String(n.id) === String(openId))
        if (t) { setSelected(t); setWriting(false) }
      }).catch(() => {})
    }
  }, [openId, notices])

  const openDetail = async (n) => {
    setSelected(n)
    setWriting(false)
    if (!n.isRead) {
      try {
        await http.post(`/notices/${n.id}/read`)
        setNotices(list => list.map(x => x.id === n.id ? { ...x, isRead: true } : x))
        setSelected(prev => prev ? { ...prev, isRead: true } : prev)
        const cur = useStore.getState().unreadNoticeCount || 0
        const next = Math.max(0, cur - 1)
        useStore.setState({ unreadNoticeCount: next })
        window.dispatchEvent(new CustomEvent('at:notice:read', { detail: { count: next } }))
      } catch {}
    }
  }

  const handleSave = async () => {
    if (!form.title.trim() || !form.content.trim()) return
    setSaving(true)
    try {
      await http.post('/notices', form)
      setForm({ title:'', content:'' }); setWriting(false); load()
    } catch { alert('저장 실패') } finally { setSaving(false) }
  }

  const handleDelete = (id) => {
    setConfirmState({
      message: '공지를 삭제하시겠습니까?',
      confirmLabel: '삭제', danger: true,
      onConfirm: async () => {
        try {
          await http.delete(`/notices/${id}`)
          setSelected(null); load()
        } catch { alert('삭제 실패') }
      },
    })
  }

  const filtered = notices.filter(n => tab === 'unread' ? !n.isRead : true)
  const unreadCnt = notices.filter(n => !n.isRead).length

  // ── 목록 JSX ──
  const listJSX = (
    <div style={{ display:'flex', flexDirection:'column', height:'100%',
      background: 'var(--bg-surface)',
      borderRight: fullPage ? '0.5px solid var(--border-s)' : 'none',
      width: fullPage ? 280 : '100%', flexShrink:0 }}>

      <div style={{ padding:'10px 14px 8px', borderBottom:'0.5px solid var(--border-s)', flexShrink:0 }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:8 }}>
          <span style={{ fontSize:15, fontWeight:700, color:'var(--text-1)' }}>공지사항</span>
          {isAdmin && !writing && (
            <button onClick={() => { setWriting(true); setSelected(null) }}
              style={{ display:'flex', alignItems:'center', gap:4, border:'none',
                background:'var(--accent)', color:'#fff', borderRadius:8,
                padding:'4px 10px', fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
              <PenLine size={12} /> 작성
            </button>
          )}
        </div>
        <div style={{ display:'flex', gap:4 }}>
          {[['all','전체',notices.length],['unread','안읽음',unreadCnt]].map(([key,lbl,cnt]) => (
            <button key={key} onClick={() => setTab(key)}
              style={{ flex:1, padding:'5px 0', borderRadius:7, border:'none', cursor:'pointer',
                fontFamily:'inherit', fontSize:11.5, fontWeight: tab===key ? 600 : 400,
                background: tab===key ? 'rgba(255,255,255,0.92)' : 'var(--hover-bg, rgba(127,127,127,0.12))',
                color: tab===key ? '#0f172a' : 'var(--text-3)',
                display:'flex', alignItems:'center', justifyContent:'center', gap:4 }}>
              {lbl}
              {cnt > 0 && (
                <span style={{ fontSize:10, padding:'0 5px', borderRadius:8, fontWeight:700,
                  background: 'var(--accent)', color:'#fff' }}>
                  {cnt}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div style={{ flex:1, overflowY:'auto' }}>
        {loading ? (
          <div style={{ display:'flex', justifyContent:'center', padding:40 }}>
            <Loader size={22} style={{ color:'var(--text-4)', animation:'spin 1s linear infinite' }} />
          </div>
        ) : error ? (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:8, padding:40, color:'var(--text-4)' }}>
            <AlertCircle size={28}/><span style={{ fontSize:12 }}>{error}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:8, padding:40, color:'var(--text-4)' }}>
            <Megaphone size={32}/><span style={{ fontSize:12 }}>공지사항이 없습니다.</span>
          </div>
        ) : filtered.map(n => (
          <div key={n.id} onClick={() => openDetail(n)}
            style={{ padding:'10px 14px', cursor:'pointer',
              borderBottom:'0.5px solid var(--border-s)',
              background: selected?.id === n.id ? 'rgba(0,0,0,0.04)' : 'transparent',
              borderLeft: selected?.id === n.id ? '3px solid var(--accent)' : '3px solid transparent',
              transition:'background .1s' }}
            onMouseEnter={e => { if (selected?.id !== n.id) e.currentTarget.style.background='rgba(0,0,0,0.03)' }}
            onMouseLeave={e => { if (selected?.id !== n.id) e.currentTarget.style.background='transparent' }}>
            <div style={{ display:'flex', alignItems:'center', gap:7, marginBottom:3 }}>
              {!n.isRead && <span style={{ width:6, height:6, borderRadius:'50%', background:'var(--accent)', flexShrink:0 }} />}
              <span style={{ fontSize:13, fontWeight: n.isRead ? 400 : 600, color:'var(--text-1)',
                flex:1, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis',
                paddingLeft: n.isRead ? 13 : 0 }}>
                {n.title}
              </span>
            </div>
            <div style={{ fontSize:11, color:'var(--text-3)', paddingLeft:13 }}>{fmtDate(n.createdAt)}</div>
          </div>
        ))}
      </div>
    </div>
  )

  // ── 상세 JSX ──
  const detailJSX = selected ? (
    <div style={{ flex:1, display:'flex', flexDirection:'column', background:'var(--bg-surface)', minWidth:0 }}>
      <div style={{ height:46, borderBottom:'0.5px solid var(--border-s)', display:'flex',
        alignItems:'center', padding:'0 20px', gap:10, flexShrink:0, background:'var(--bg-surface)' }}>
        {!fullPage && (
          <button onClick={() => setSelected(null)}
            style={{ display:'flex', alignItems:'center', gap:3, border:'none', background:'none',
              cursor:'pointer', color:'var(--text-3)', fontSize:12.5, fontFamily:'inherit' }}>
            <ChevronLeft size={15}/> 목록
          </button>
        )}
        <span style={{ fontWeight:600, fontSize:14, color:'var(--text-1)', flex:1 }}>{selected.title}</span>
        {isAdmin && (
          <button onClick={() => handleDelete(selected.id)}
            style={{ display:'flex', alignItems:'center', gap:4,
              border:'0.5px solid rgba(239,68,68,0.4)', background:'rgba(239,68,68,0.06)',
              color:'#e05252', borderRadius:7, padding:'4px 10px',
              fontSize:11, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
            <Trash2 size={11}/> 삭제
          </button>
        )}
      </div>
      <div style={{ ...FROW, alignItems:'center' }}>
        <span style={FLBL}>보낸사람</span>
        <div style={{ display:'flex', alignItems:'center', gap:8, flex:1, minWidth:0 }}>
          <Av name={selected.authorName || '관리자'} size={22} />
          <span style={{ fontSize:13, fontWeight:600, color:'var(--text-1)' }}>
            {selected.authorName || '시스템관리자'}
          </span>
          <span style={{ fontSize:11.5, color:'var(--text-3)', marginLeft:'auto', whiteSpace:'nowrap' }}>
            {fmtDate(selected.createdAt)}
          </span>
        </div>
      </div>
      <div style={{ ...FROW, alignItems:'center' }}>
        <span style={FLBL}>제목</span>
        <span style={{ fontSize:13, fontWeight:700, color:'var(--text-1)', flex:1 }}>{selected.title}</span>
      </div>
      <div style={{ flex:1, overflowY:'auto', padding:'20px 22px' }}>
        <div style={{ fontSize:14, color:'var(--text-1)', lineHeight:1.9, whiteSpace:'pre-wrap' }}>
          {selected.content || ''}
        </div>
      </div>
    </div>
  ) : (
    <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center',
      justifyContent:'center', gap:12, color:'var(--text-4)', background:'var(--bg-surface)' }}>
      <Megaphone size={40} strokeWidth={1}/>
      <span style={{ fontSize:13 }}>공지사항을 선택하세요</span>
    </div>
  )

  // ── 작성 JSX ──
  const writeJSX = (
    <div style={{ flex:1, display:'flex', flexDirection:'column', background:'var(--bg-surface)', minWidth:0 }}>
      <div style={{ height:46, borderBottom:'0.5px solid var(--border-s)', display:'flex',
        alignItems:'center', padding:'0 20px', gap:10, flexShrink:0 }}>
        <button onClick={() => setWriting(false)}
          style={{ display:'flex', alignItems:'center', gap:3, border:'none', background:'none',
            cursor:'pointer', color:'var(--text-3)', fontSize:12.5, fontFamily:'inherit' }}>
          <ChevronLeft size={15}/> 목록
        </button>
        <span style={{ fontWeight:600, fontSize:14, color:'var(--text-1)', flex:1 }}>공지 작성</span>
      </div>
      <div style={{ flex:1, overflowY:'auto', padding:20, display:'flex', flexDirection:'column', gap:12 }}>
        <input placeholder="제목" value={form.title}
          onChange={e => setForm(f=>({...f, title:e.target.value}))}
          style={{ border:'0.5px solid var(--border-s)', borderRadius:8, padding:'9px 12px',
            fontSize:13, outline:'none', fontFamily:'inherit', background:'var(--bg-surface)', color:'var(--text-1)' }} />
        <textarea placeholder="내용을 입력하세요" value={form.content}
          onChange={e => setForm(f=>({...f, content:e.target.value}))}
          rows={12} style={{ border:'0.5px solid var(--border-s)', borderRadius:8, padding:'9px 12px',
            fontSize:13, outline:'none', resize:'vertical', fontFamily:'inherit', lineHeight:1.7,
            background:'var(--bg-surface)', color:'var(--text-1)' }} />
        <button onClick={handleSave} disabled={saving}
          style={{ background:'var(--accent)', color:'#fff', border:'none', borderRadius:8,
            padding:'10px 0', fontSize:13, fontWeight:700, cursor:'pointer',
            opacity:saving?0.6:1, fontFamily:'inherit' }}>
          {saving ? '저장 중...' : '등록'}
        </button>
      </div>
    </div>
  )

  // ── fullPage: 좌목록 + 우(상세 or 작성) ──
  if (fullPage) {
    // fullPage: 좌측 목록은 Sidebar의 NoticeSubNav가 담당
    // 우측 상세/작성만 표시
    return (
      <div style={{ display:'flex', width:'100%', height:'100%' }}>
        {writing ? writeJSX : detailJSX}
      </div>
    )
  }

  // ── 사이드 패널 (단일 뷰) ──
  if (writing) return (
    <div style={{ display:'flex', flexDirection:'column', width:'100%', height:'100%',
      background:'var(--bg-surface)', fontFamily:'inherit' }}>
      {writeJSX}
    </div>
  )
  if (selected) return (
    <div style={{ display:'flex', flexDirection:'column', width:'100%', height:'100%',
      background:'var(--bg-surface)', fontFamily:'inherit' }}>
      {detailJSX}
    </div>
  )
  return (
    <>
      <div style={{ display:'flex', flexDirection:'column', width:'100%', height:'100%',
        background:'var(--bg-surface)', fontFamily:'inherit' }}>
        {listJSX}
      </div>
      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </>
  )
}
