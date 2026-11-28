// 경로: client/src/pages/admin/AdminNotices.jsx
// 기능: 공지사항 관리 — 작성 / 수정 / 삭제 / 활성화·중지 / 상단고정
// 작성일: 2026-04-27

import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2, RefreshCw, CheckCircle, PauseCircle, Pin, X, Megaphone } from 'lucide-react'
import { adminAPI } from '../../api/adminApi'
import { appConfirm } from '../../components/ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업

const PRIORITY_META = {
  0: { label: '일반', color: '#64748b', bg: 'rgba(100,116,139,0.12)' },
  1: { label: '중요', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
  2: { label: '긴급', color: '#ef4444', bg: 'rgba(239,68,68,0.12)' },
}
const SCOPE_META = {
  all:    { label: '전체', color: '#22c55e' },
  tenant: { label: '회원사', color: '#3b82f6' },
}

function fmtDate(d) {
  if (!d) return '-'
  const dt = new Date(d)
  const pad = v => String(v).padStart(2, '0')
  return `${dt.getFullYear()}.${pad(dt.getMonth()+1)}.${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`
}

// ────────────────────────────────────────────────────
// 작성/수정 모달
// ────────────────────────────────────────────────────
function NoticeFormModal({ notice, onClose, onSave }) {
  const isEdit = !!notice?.id
  const [form, setForm] = useState({
    title:     notice?.title    || '',
    content:   notice?.content  || '',
    isActive:  notice?.isActive ?? true,
    isPinned:  notice?.isPinned ?? false,
    priority:  notice?.priority ?? 0,
    scope:     notice?.scope    || 'all',
    startAt:   notice?.startAt ? notice.startAt.slice(0, 16) : '',
    endAt:     notice?.endAt   ? notice.endAt.slice(0, 16) : '',
  })
  const [saving, setSaving] = useState(false)

  async function submit() {
    if (!form.title.trim() || !form.content.trim()) {
      alert('제목과 내용을 입력하세요')
      return
    }
    setSaving(true)
    try {
      const payload = {
        title:    form.title.trim(),
        content:  form.content.trim(),
        isActive: !!form.isActive,
        isPinned: !!form.isPinned,
        priority: Number(form.priority),
        scope:    form.scope,
        startAt:  form.startAt ? new Date(form.startAt).toISOString() : null,
        endAt:    form.endAt   ? new Date(form.endAt).toISOString()   : null,
      }
      if (isEdit) await adminAPI.updateNotice(notice.id, payload)
      else        await adminAPI.createNotice(payload)
      onSave?.()
      onClose()
    } catch (e) {
      alert('저장 실패: ' + e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{
      position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.7)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:20,
    }} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{
        width:560, maxWidth:'100%', maxHeight:'90vh',
        background:'var(--ad-card)', borderRadius:12,
        border:'1px solid rgba(15,23,42,0.10)',
        display:'flex', flexDirection:'column',
      }}>
        {/* 헤더 */}
        <div style={{
          padding:'14px 18px', borderBottom:'1px solid rgba(15,23,42,0.06)',
          display:'flex', alignItems:'center', justifyContent:'space-between',
          flexShrink:0,
        }}>
          <span style={{ fontSize:14, fontWeight:700, color:'var(--ad-text)' }}>
            {isEdit ? '공지 수정' : '공지 작성'}
          </span>
          <button onClick={onClose}
            style={{ background:'none', border:'none', color:'var(--ad-sub)', cursor:'pointer', fontSize:18 }}>
            ✕
          </button>
        </div>

        {/* 본문 — 스크롤 */}
        <div style={{ padding:'16px 18px', overflowY:'auto', display:'flex', flexDirection:'column', gap:12 }}>

          <div>
            <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>제목 *</label>
            <input value={form.title} onChange={e => setForm(p => ({ ...p, title: e.target.value }))}
              placeholder="공지 제목 (200자 이내)"
              maxLength={200}
              style={{
                width:'100%', padding:'8px 10px', borderRadius:7,
                border:'1px solid rgba(15,23,42,0.12)',
                background:'rgba(15,23,42,0.05)', color:'var(--ad-text)',
                fontSize:13, fontFamily:'inherit', outline:'none', boxSizing:'border-box',
              }}/>
          </div>

          <div>
            <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>내용 *</label>
            <textarea value={form.content} onChange={e => setForm(p => ({ ...p, content: e.target.value }))}
              rows={8}
              placeholder="공지사항 내용을 입력하세요. 줄바꿈 그대로 표시됩니다."
              style={{
                width:'100%', padding:'8px 10px', borderRadius:7,
                border:'1px solid rgba(15,23,42,0.12)',
                background:'rgba(15,23,42,0.05)', color:'var(--ad-text)',
                fontSize:13, fontFamily:'inherit', outline:'none', resize:'vertical',
                lineHeight:1.7, boxSizing:'border-box',
              }}/>
          </div>

          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
            <div>
              <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>중요도</label>
              <select value={form.priority} onChange={e => setForm(p => ({ ...p, priority: Number(e.target.value) }))}
                style={{
                  width:'100%', padding:'8px 10px', borderRadius:7,
                  border:'1px solid rgba(15,23,42,0.12)',
                  background:'rgba(15,23,42,0.05)', color:'var(--ad-text)',
                  fontSize:13, fontFamily:'inherit', outline:'none', boxSizing:'border-box',
                }}>
                <option value={0}>일반</option>
                <option value={1}>중요</option>
                <option value={2}>긴급</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>대상</label>
              <select value={form.scope} onChange={e => setForm(p => ({ ...p, scope: e.target.value }))}
                style={{
                  width:'100%', padding:'8px 10px', borderRadius:7,
                  border:'1px solid rgba(15,23,42,0.12)',
                  background:'rgba(15,23,42,0.05)', color:'var(--ad-text)',
                  fontSize:13, fontFamily:'inherit', outline:'none', boxSizing:'border-box',
                }}>
                <option value="all">전체 사용자</option>
                <option value="tenant">특정 회원사 (현재 미지원)</option>
              </select>
            </div>
          </div>

          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
            <div>
              <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>게시 시작 (선택)</label>
              <input type="datetime-local" value={form.startAt}
                onChange={e => setForm(p => ({ ...p, startAt: e.target.value }))}
                style={{
                  width:'100%', padding:'7px 10px', borderRadius:7,
                  border:'1px solid rgba(15,23,42,0.12)',
                  background:'rgba(15,23,42,0.05)', color:'var(--ad-text)',
                  fontSize:12, fontFamily:'inherit', outline:'none', boxSizing:'border-box',
                  colorScheme: 'dark',
                }}/>
            </div>
            <div>
              <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>게시 종료 (선택)</label>
              <input type="datetime-local" value={form.endAt}
                onChange={e => setForm(p => ({ ...p, endAt: e.target.value }))}
                style={{
                  width:'100%', padding:'7px 10px', borderRadius:7,
                  border:'1px solid rgba(15,23,42,0.12)',
                  background:'rgba(15,23,42,0.05)', color:'var(--ad-text)',
                  fontSize:12, fontFamily:'inherit', outline:'none', boxSizing:'border-box',
                  colorScheme: 'dark',
                }}/>
            </div>
          </div>

          <div style={{ display:'flex', gap:14, marginTop:4 }}>
            <label style={{
              display:'flex', alignItems:'center', gap:6, cursor:'pointer',
              fontSize:12, color:'#a0b0cc',
            }}>
              <input type="checkbox" checked={form.isActive}
                onChange={e => setForm(p => ({ ...p, isActive: e.target.checked }))} />
              즉시 게시 활성화
            </label>
            <label style={{
              display:'flex', alignItems:'center', gap:6, cursor:'pointer',
              fontSize:12, color:'#a0b0cc',
            }}>
              <input type="checkbox" checked={form.isPinned}
                onChange={e => setForm(p => ({ ...p, isPinned: e.target.checked }))} />
              상단 고정
            </label>
          </div>
        </div>

        {/* 푸터 */}
        <div style={{
          padding:'12px 18px', borderTop:'1px solid rgba(15,23,42,0.06)',
          display:'flex', justifyContent:'flex-end', gap:8,
          flexShrink:0,
        }}>
          <button onClick={onClose}
            style={{
              padding:'8px 16px', borderRadius:7,
              background:'rgba(15,23,42,0.06)', color:'#a0b0cc',
              border:'1px solid rgba(15,23,42,0.12)',
              fontSize:12, fontFamily:'inherit', cursor:'pointer',
            }}>
            취소
          </button>
          <button onClick={submit} disabled={saving}
            style={{
              padding:'8px 18px', borderRadius:7,
              background: saving ? 'rgba(245,158,11,0.4)' : '#f59e0b',
              color:'#fff', border:'none', fontSize:12, fontWeight:600,
              fontFamily:'inherit', cursor: saving ? 'default' : 'pointer',
            }}>
            {saving ? '저장 중...' : (isEdit ? '수정' : '등록')}
          </button>
        </div>
      </div>
    </div>
  )
}

// ────────────────────────────────────────────────────
// 메인 페이지
// ────────────────────────────────────────────────────
export default function AdminNotices() {
  const [list, setList]       = useState([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(null)   // null | {} (작성) | {...} (수정)
  // [v2 모바일] 화면 너비 감시
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth <= 767
  )
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 767)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  async function load() {
    setLoading(true)
    try { setList(await adminAPI.notices()) }
    catch (e) { console.error(e); alert('공지사항 조회 실패: ' + e.message) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  async function toggle(id) {
    try {
      await adminAPI.toggleNotice(id)
      await load()
    } catch (e) { alert('상태 변경 실패: ' + e.message) }
  }

  async function remove(id, title) {
    if (!await appConfirm(`공지 "${title}" 을(를) 삭제하시겠습니까?`)) return
    try {
      await adminAPI.deleteNotice(id)
      await load()
    } catch (e) { alert('삭제 실패: ' + e.message) }
  }

  return (
    <div>
      {/* 헤더 */}
      <div style={{
        display:'flex', alignItems:'center', justifyContent:'space-between',
        marginBottom:20, paddingBottom:16, borderBottom:'1px solid rgba(15,23,42,0.06)',
      }}>
        <div>
          <h2 style={{ fontSize:18, fontWeight:700, color:'var(--ad-text)', margin:0 }}>
            공지사항 관리
          </h2>
          <p style={{ fontSize:11, color:'var(--ad-muted)', margin:'4px 0 0' }}>
            시스템 공지 작성 · 게시 제어 · 사용자 알림 발송
          </p>
        </div>
        <div style={{ display:'flex', gap:8 }}>
          <button onClick={load} disabled={loading}
            style={{
              display:'flex', alignItems:'center', gap:6,
              padding:'8px 14px', borderRadius:8,
              background:'rgba(15,23,42,0.06)', color:'#a0b0cc',
              border:'1px solid rgba(15,23,42,0.12)',
              fontSize:12, fontFamily:'inherit', cursor:'pointer',
            }}>
            <RefreshCw size={13} style={{ animation: loading ? 'spin 1s linear infinite' : '' }}/>
            새로고침
          </button>
          <button onClick={() => setEditing({})}
            style={{
              display:'flex', alignItems:'center', gap:6,
              padding:'8px 14px', borderRadius:8,
              background:'#f59e0b', color:'#fff', border:'none',
              fontSize:12, fontWeight:600, fontFamily:'inherit', cursor:'pointer',
            }}>
            <Plus size={13} />
            공지 작성
          </button>
        </div>
      </div>

      {/* 통계 */}
      <div style={{
        display:'grid',
        gridTemplateColumns: isMobile ? '1fr 1fr 1fr' : 'repeat(3, 1fr)',
        gap: isMobile ? 8 : 12, marginBottom:20,
      }}>
        <div style={{
          padding:'14px 18px', borderRadius:10,
          background:'rgba(34,197,94,0.05)', border:'1px solid rgba(34,197,94,0.18)',
        }}>
          <div style={{ fontSize:10, color:'var(--ad-muted)', marginBottom:4 }}>게시중</div>
          <div style={{ fontSize:20, fontWeight:700, color:'#22c55e' }}>
            {list.filter(n => n.isActive).length}건
          </div>
        </div>
        <div style={{
          padding:'14px 18px', borderRadius:10,
          background:'rgba(100,116,139,0.05)', border:'1px solid rgba(100,116,139,0.18)',
        }}>
          <div style={{ fontSize:10, color:'var(--ad-muted)', marginBottom:4 }}>중지</div>
          <div style={{ fontSize:20, fontWeight:700, color:'#94a3b8' }}>
            {list.filter(n => !n.isActive).length}건
          </div>
        </div>
        <div style={{
          padding:'14px 18px', borderRadius:10,
          background:'rgba(245,158,11,0.05)', border:'1px solid rgba(245,158,11,0.18)',
        }}>
          <div style={{ fontSize:10, color:'var(--ad-muted)', marginBottom:4 }}>총 조회수</div>
          <div style={{ fontSize:20, fontWeight:700, color:'#f59e0b' }}>
            {list.reduce((s, n) => s + (n.viewCount || 0), 0).toLocaleString()}
          </div>
        </div>
      </div>

      {/* 목록 */}
      <div style={{
        background:'rgba(15,23,42,0.03)', borderRadius:10,
        border:'1px solid rgba(15,23,42,0.06)', overflow:'hidden',
      }}>
        {loading && list.length === 0 ? (
          <div style={{ padding:48, textAlign:'center', color:'var(--ad-sub)', fontSize:13 }}>
            불러오는 중...
          </div>
        ) : list.length === 0 ? (
          <div style={{
            padding:48, textAlign:'center', color:'var(--ad-sub)',
            display:'flex', flexDirection:'column', alignItems:'center', gap:12,
          }}>
            <Megaphone size={36} style={{ opacity: 0.4 }}/>
            <span style={{ fontSize:13 }}>등록된 공지사항이 없습니다</span>
          </div>
        ) : isMobile ? (
          /* [v2 모바일] 카드 리스트 */
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {list.map(n => {
              const pm = PRIORITY_META[n.priority] || PRIORITY_META[0]
              const sm = SCOPE_META[n.scope] || SCOPE_META.all
              return (
                <div key={n.id} style={{
                  padding: '14px 16px',
                  borderBottom: '1px solid rgba(15,23,42,0.05)',
                  display: 'flex', flexDirection: 'column', gap: 8,
                }}>
                  {/* 1줄: 상태 + 중요도 + 대상 + 핀 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {n.isActive ? (
                      <span style={{
                        fontSize:10, fontWeight:600, padding:'2px 8px', borderRadius:5,
                        background:'rgba(34,197,94,0.12)', color:'#22c55e',
                      }}>● 게시중</span>
                    ) : (
                      <span style={{
                        fontSize:10, fontWeight:600, padding:'2px 8px', borderRadius:5,
                        background:'rgba(100,116,139,0.12)', color:'#94a3b8',
                      }}>중지</span>
                    )}
                    <span style={{
                      fontSize:10, fontWeight:600, padding:'2px 7px', borderRadius:4,
                      background: pm.bg, color: pm.color,
                    }}>{pm.label}</span>
                    <span style={{ fontSize:11, color: sm.color }}>{sm.label}</span>
                    {n.isPinned && <Pin size={12} style={{ color:'#f59e0b', marginLeft: 'auto' }}/>}
                  </div>
                  {/* 2줄: 제목 */}
                  <div style={{ fontSize: 14, color: 'var(--ad-text)', fontWeight: 500, lineHeight: 1.4 }}>
                    {n.title}
                  </div>
                  {/* 3줄: 내용 미리보기 */}
                  <div style={{
                    fontSize: 11, color: '#5a6a8a',
                    overflow: 'hidden', textOverflow: 'ellipsis',
                    display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2,
                  }}>
                    {n.content || ''}
                  </div>
                  {/* 4줄: 메타 정보 */}
                  <div style={{
                    fontSize: 10, color: 'var(--ad-muted)',
                    display: 'flex', alignItems: 'center', gap: 8,
                  }}>
                    <span>조회 {(n.viewCount || 0).toLocaleString()}</span>
                    <span>·</span>
                    <span>{fmtDate(n.createdAt)}</span>
                  </div>
                  {/* 5줄: 작업 버튼 */}
                  <div style={{ display:'flex', gap:6, marginTop: 4 }}>
                    <button onClick={() => setEditing(n)}
                      style={{
                        flex: 1, padding:'10px 0', borderRadius:6,
                        background:'rgba(245,158,11,0.10)',
                        border:'1px solid rgba(245,158,11,0.30)',
                        color:'#f59e0b', fontSize:12, fontWeight:600,
                        cursor:'pointer', fontFamily:'inherit',
                        display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                        minHeight: 44,
                      }}>
                      <Edit2 size={12}/> 수정
                    </button>
                    <button onClick={() => toggle(n.id)}
                      style={{
                        flex: 1, padding:'10px 0', borderRadius:6,
                        background: n.isActive ? 'rgba(239,68,68,0.10)' : 'rgba(34,197,94,0.10)',
                        border: n.isActive ? '1px solid rgba(239,68,68,0.30)' : '1px solid rgba(34,197,94,0.30)',
                        color: n.isActive ? '#ef4444' : '#22c55e',
                        fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:'inherit',
                        display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                        minHeight: 44,
                      }}>
                      {n.isActive ? <><PauseCircle size={12}/> 중지</> : <><CheckCircle size={12}/> 게시</>}
                    </button>
                    <button onClick={() => remove(n.id, n.title)}
                      style={{
                        width: 50, padding:'10px 0', borderRadius:6,
                        background:'rgba(100,116,139,0.10)',
                        border:'1px solid rgba(100,116,139,0.30)',
                        color:'#94a3b8', fontSize:12, fontWeight:600,
                        cursor:'pointer', fontFamily:'inherit',
                        display:'flex', alignItems:'center', justifyContent:'center',
                        minHeight: 44,
                      }}>
                      <Trash2 size={12}/>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <table style={{ width:'100%', borderCollapse:'collapse' }}>
            <thead>
              <tr style={{ background:'rgba(15,23,42,0.04)', borderBottom:'1px solid rgba(15,23,42,0.06)' }}>
                <th style={{ padding:'10px 16px', textAlign:'left', fontSize:11, color:'var(--ad-muted)', fontWeight:600, width:80 }}>상태</th>
                <th style={{ padding:'10px 8px', textAlign:'left', fontSize:11, color:'var(--ad-muted)', fontWeight:600 }}>제목</th>
                <th style={{ padding:'10px 8px', textAlign:'center', fontSize:11, color:'var(--ad-muted)', fontWeight:600, width:70 }}>중요도</th>
                <th style={{ padding:'10px 8px', textAlign:'center', fontSize:11, color:'var(--ad-muted)', fontWeight:600, width:70 }}>대상</th>
                <th style={{ padding:'10px 8px', textAlign:'right', fontSize:11, color:'var(--ad-muted)', fontWeight:600, width:70 }}>조회</th>
                <th style={{ padding:'10px 8px', textAlign:'left', fontSize:11, color:'var(--ad-muted)', fontWeight:600, width:140 }}>작성일</th>
                <th style={{ padding:'10px 16px', textAlign:'right', fontSize:11, color:'var(--ad-muted)', fontWeight:600, width:160 }}>작업</th>
              </tr>
            </thead>
            <tbody>
              {list.map(n => {
                const pm = PRIORITY_META[n.priority] || PRIORITY_META[0]
                const sm = SCOPE_META[n.scope] || SCOPE_META.all
                return (
                  <tr key={n.id} style={{ borderBottom:'1px solid rgba(15,23,42,0.05)' }}>
                    <td style={{ padding:'10px 16px' }}>
                      {n.isActive ? (
                        <span style={{
                          fontSize:10, fontWeight:600, padding:'2px 8px', borderRadius:5,
                          background:'rgba(34,197,94,0.12)', color:'#22c55e',
                        }}>● 게시중</span>
                      ) : (
                        <span style={{
                          fontSize:10, fontWeight:600, padding:'2px 8px', borderRadius:5,
                          background:'rgba(100,116,139,0.12)', color:'#94a3b8',
                        }}>중지</span>
                      )}
                    </td>
                    <td style={{ padding:'10px 8px' }}>
                      <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                        {n.isPinned && <Pin size={11} style={{ color:'#f59e0b', flexShrink:0 }}/>}
                        <span style={{ fontSize:13, color:'var(--ad-text)', fontWeight: n.isPinned ? 600 : 500 }}>
                          {n.title}
                        </span>
                      </div>
                      <div style={{
                        fontSize:11, color:'#5a6a8a', marginTop:2,
                        whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', maxWidth:600,
                      }}>
                        {(n.content || '').slice(0, 80)}{n.content?.length > 80 && '…'}
                      </div>
                    </td>
                    <td style={{ padding:'10px 8px', textAlign:'center' }}>
                      <span style={{
                        fontSize:10, fontWeight:600, padding:'2px 7px', borderRadius:4,
                        background: pm.bg, color: pm.color,
                      }}>{pm.label}</span>
                    </td>
                    <td style={{ padding:'10px 8px', textAlign:'center' }}>
                      <span style={{ fontSize:11, color: sm.color }}>{sm.label}</span>
                    </td>
                    <td style={{ padding:'10px 8px', textAlign:'right', fontSize:11, color:'#a0b0cc' }}>
                      {(n.viewCount || 0).toLocaleString()}
                    </td>
                    <td style={{ padding:'10px 8px', fontSize:11, color:'var(--ad-muted)' }}>
                      {fmtDate(n.createdAt)}
                    </td>
                    <td style={{ padding:'10px 16px', textAlign:'right' }}>
                      <div style={{ display:'flex', gap:5, justifyContent:'flex-end' }}>
                        <button onClick={() => setEditing(n)} title="수정"
                          style={{
                            display:'flex', alignItems:'center', gap:3,
                            padding:'4px 9px', borderRadius:5,
                            background:'rgba(245,158,11,0.10)',
                            border:'1px solid rgba(245,158,11,0.30)',
                            color:'#f59e0b', fontSize:10, fontWeight:600,
                            cursor:'pointer', fontFamily:'inherit',
                          }}>
                          <Edit2 size={10}/> 수정
                        </button>
                        <button onClick={() => toggle(n.id)} title={n.isActive ? '게시 중지' : '게시 시작'}
                          style={{
                            display:'flex', alignItems:'center', gap:3,
                            padding:'4px 9px', borderRadius:5,
                            background: n.isActive ? 'rgba(239,68,68,0.10)' : 'rgba(34,197,94,0.10)',
                            border: n.isActive ? '1px solid rgba(239,68,68,0.30)' : '1px solid rgba(34,197,94,0.30)',
                            color: n.isActive ? '#ef4444' : '#22c55e',
                            fontSize:10, fontWeight:600, cursor:'pointer', fontFamily:'inherit',
                          }}>
                          {n.isActive ? <><PauseCircle size={10}/> 중지</> : <><CheckCircle size={10}/> 게시</>}
                        </button>
                        <button onClick={() => remove(n.id, n.title)} title="삭제"
                          style={{
                            display:'flex', alignItems:'center', gap:3,
                            padding:'4px 9px', borderRadius:5,
                            background:'rgba(100,116,139,0.10)',
                            border:'1px solid rgba(100,116,139,0.30)',
                            color:'#94a3b8', fontSize:10, fontWeight:600,
                            cursor:'pointer', fontFamily:'inherit',
                          }}>
                          <Trash2 size={10}/>
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 작성/수정 모달 */}
      {editing && (
        <NoticeFormModal
          notice={editing}
          onClose={() => setEditing(null)}
          onSave={() => load()}
        />
      )}

      <style>{`@keyframes spin { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }`}</style>
    </div>
  )
}
