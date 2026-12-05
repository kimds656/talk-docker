/* ── 커스텀 Confirm 다이얼로그 ── */
function ConfirmDialog({ message, onConfirm, onCancel }) {
  return (
    <div style={{ position:'fixed', inset:0, zIndex:2000, background:'rgba(0,0,0,.5)',
      display:'flex', alignItems:'center', justifyContent:'center' }}>
      <div style={{ background:'var(--bg-surface)', borderRadius:12, padding:'24px 28px',
        width:340, boxShadow:'0 8px 32px rgba(0,0,0,.22)', border:'0.5px solid var(--border-s)' }}>
        <div style={{ fontSize:14, color:'var(--text-1)', lineHeight:1.7, marginBottom:20 }}>
          {message}
        </div>
        <div style={{ display:'flex', justifyContent:'flex-end', gap:8 }}>
          <button onClick={onCancel}
            style={{ height:34, padding:'0 18px', border:'0.5px solid var(--border-s)',
              borderRadius:8, background:'var(--bg-page)', fontSize:13, color:'var(--text-2)',
              cursor:'pointer', fontFamily:'inherit', fontWeight:500 }}>취소</button>
          <button onClick={onConfirm}
            style={{ height:34, padding:'0 18px', border:'none',
              borderRadius:8, background:'var(--accent)', fontSize:13, color:'#fff',
              cursor:'pointer', fontFamily:'inherit', fontWeight:700 }}>확인</button>
        </div>
      </div>
    </div>
  )
}

// MemoModal v5 — 네이버 메모 방식 폴더 관리 적용
// 사용자가 폴더 추가/수정/삭제 가능 (localStorage 기반)
// 카드 더블클릭 -> 편집 팝업 / 메모 쓰기 버튼 -> 새 작성 팝업
import { useState, useEffect, useRef, useCallback } from 'react'
import { useSwipeDown } from '../../hooks/useSwipeDown'
import { X, Plus, Star, Trash2, Search,
         FileText, Paperclip, Download, LayoutGrid, List, Save } from 'lucide-react'
import WysiwygEditor from '../ui/WysiwygEditor'
import http, { uploadFile } from '../../api'
import useStore from '../../store/useStore'
import {
  fetchFolders,
  colorMeta, FOLDER_COLORS,
} from '../../utils/memoFolders'
import { appConfirm } from '../ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업
import { PreviewOpenButton } from '../chat/FileOpenLinks'   // [NEW 2026-12-05] 첨부 '열기' — 화면 안 미리보기

// [FIX 시간포맷] 방금/분전/시간전 사용 안함 → 항상 yyyy.MM.dd HH:mm 전체 표시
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
function fmtShort(iso) { return fmtSmart(iso) }

// 현재 폴더 목록에서 태그와 매칭되는 폴더 찾기
// [DB] folders 배열을 인자로 받도록 변경 (localStorage 의존 제거)
function getMatchedFolder(tags, folders = []) {
  if (!tags?.length || !folders.length) return null
  return folders.find(f =>
    tags.some(t => t.name === f.label || t.label === f.label || t.id === f.id)
  ) || null
}

function getCardBg(tags, folders = []) {
  const f = getMatchedFolder(tags, folders)
  return f ? colorMeta(f.colorId).cardBg : 'var(--bg-surface)'
}

/* ══════════════════════════════════════════════
   메모 편집 팝업
══════════════════════════════════════════════ */
function MemoPopup({ memo, onClose, onSaved, onDeleted, onFoldersChanged }) {
  const { bumpMemoVersion } = useStore()
  const [title,       setTitle]       = useState(memo?.title || '')
  const [content,     setContent]     = useState(memo?.content || '')
  const [tags,        setTags]        = useState(memo?.tags || [])
  const [starred,     setStarred]     = useState(memo?.isStarred || false)
  const [saving,      setSaving]      = useState(false)
  const [confirmDlg,  setConfirmDlg]  = useState(false)
  // [FIX] 서버에서 오는 attachments 필드명 정규화 (file_name → fileName 등)
  const [attachments, setAttachments] = useState(
    (memo?.attachments || []).map(a => ({
      id:       a.id,
      fileName: a.fileName || a.file_name || a.name || '파일',
      fileSize: a.fileSize || a.file_size || 0,
      fileUrl:  a.fileUrl  || a.file_url  || a.url || '',
    }))
  )
  const [folders,     setFolders]     = useState([])
  const fileRef    = useRef(null)
  const contentRef = useRef(content)
  const isNew = !memo?.id

  // 모바일 바텀시트 — 선언 누락 수정 (isMobileSheet is not defined 에러 방지)
  const memoSheetRef  = useRef(null)
  const isMobileSheet = window.innerWidth <= 767
  const memoDragProps = { style:{}, onTouchStart:()=>{}, onTouchMove:()=>{}, onTouchEnd:()=>{} }

  // [DB] 폴더 목록 서버에서 로딩
  useEffect(() => {
    fetchFolders().then(list => {
      setFolders(list)
      // 현재 선택된 태그를 최신 폴더 데이터로 동기화 (색상/이름 변경 반영)
      setTags(prev => prev.map(t => {
        const updated = list.find(f => f.name === t.label || f.label === t.label)
        return updated ? { ...t, id: updated.id, label: updated.name || updated.label } : t
      }))
    }).catch(() => {})
  }, [])

  const refreshFolders = useCallback(() => {
    fetchFolders().then(list => {
      setFolders(list)
      // [FIX 2] 색상 수정 시 tags도 최신 동기화
      setTags(prev => prev.map(t => {
        const updated = list.find(f => f.name === t.label || f.label === t.label)
        return updated ? { ...t, id: updated.id, label: updated.name || updated.label } : t
      }))
      onFoldersChanged?.()
    }).catch(() => {})
  }, [onFoldersChanged])

  const save = async () => {
    const bodyContent = contentRef.current ?? content
    const finalTitle = title.trim() || '새 메모'
    setSaving(true)
    try {
      const body = {
        title: finalTitle,
        content: bodyContent,
        tags: tags.map(t => ({ id:t.id, label:t.label, name:t.label })),
        isStarred: starred,
      }

      let result
      let memoId

      if (isNew) {
        // 신규 메모 생성
        result = await http.post('/memos', body)
        memoId = result?.id
      } else {
        // 기존 메모 수정
        result = await http.patch(`/memos/${memo.id}`, body)
        memoId = memo.id
      }

      // [FIX] 첨부파일 저장: memo_attachments API로 각 파일 등록
      // 기존 저장된 파일은 id가 있음 → 새 파일(id 없음)만 등록
      if (memoId && attachments.length > 0) {
        const newAttachments = attachments.filter(a => !a.id)
        for (const a of newAttachments) {
          try {
            await http.post(`/memos/${memoId}/attachments`, {
              file_name: a.fileName || a.name || '파일',
              file_size: a.fileSize || a.size || 0,
              file_url:  a.fileUrl  || a.url  || '',
            })
          } catch(attachErr) {
            console.error('[memo attach save]', attachErr)
          }
        }
        // 저장 후 최신 첨부파일 목록 포함한 결과 재조회
        try {
          const latest = await http.get(`/memos/${memoId}`)
          result = latest || result
        } catch { }
      }

      const saved = result || {
        ...(memo || {}), ...body,
        id: memoId || `local_${Date.now()}`,
        createdAt: memo?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        attachments,
      }
      onSaved(saved)
      bumpMemoVersion()
      onClose()
    } catch(e) {
      console.error('memo save error:', e)
      alert('저장에 실패했습니다. 다시 시도해주세요.')
    } finally {
      setSaving(false)
    }
  }

  const deleteMemo = () => setConfirmDlg(true)
  const doDelete = async () => {
    setConfirmDlg(false)
    try { await http.delete(`/memos/${memo.id}`); bumpMemoVersion(); onDeleted(memo.id); onClose() } catch {}
  }

  const onFile = async e => {
    const file = e.target.files[0]; if (!file) return
    try {
      const up = await uploadFile(file)
      // [FIX] 업로드 성공 시 attachments에 추가 (id 없음 = 아직 DB 미저장)
      setAttachments(p => [...p, {
        fileName: file.name,
        fileSize: file.size,
        fileUrl:  up.url,
        // id 없음 → save() 시 /memos/:id/attachments API로 등록
      }])
    } catch(err) {
      console.error('[memo upload]', err)
      alert(err?.message || '파일 업로드에 실패했습니다.')
    } finally {
      e.target.value = ''
    }
  }

  const toggleFolder = (folder) => {
    setTags(p => {
      const exists = p.some(t => t.id === folder.id || t.label === folder.label)
      return exists
        ? p.filter(t => t.id !== folder.id && t.label !== folder.label)
        : [{ id:folder.id, label:folder.label, name:folder.label }]
    })
  }

  const Btn = ({ children, onClick, primary, danger, active, style:s }) => (
    <button onClick={onClick} style={{
      width:28, height:28, borderRadius:7, display:'flex', alignItems:'center', justifyContent:'center',
      border: danger ? '0.5px solid #fca5a5' : '0.5px solid var(--border-s)',
      background: primary ? 'var(--accent)' : active ? 'var(--accent-light)' : 'transparent',
      color: primary ? '#fff' : danger ? '#b91c1c' : active ? 'var(--accent)' : 'var(--text-3)',
      cursor:'pointer', transition:'all .12s', ...s }}>
      {children}
    </button>
  )

  return (
    <div style={{ position:'fixed', inset:0, zIndex:1000, background:'rgba(0,0,0,.42)',
      display:'flex', alignItems: window.innerWidth<=767 ? 'flex-end' : 'center', justifyContent:'center' }}
      onClick={e => { if (e.target===e.currentTarget) onClose?.() }}
      onTouchEnd={e => { if (e.target===e.currentTarget) { e.preventDefault(); onClose?.() } }}>
      <div onClick={e=>e.stopPropagation()} style={{
        background:'var(--bg-surface)', border:'0.5px solid var(--border-s)',
        width: window.innerWidth <= 767 ? '100%' : 640,
        maxHeight: window.innerWidth <= 767 ? '92dvh' : '90vh',
        height: window.innerWidth <= 767 ? '92dvh' : undefined,
        borderRadius: window.innerWidth <= 767 ? '16px 16px 0 0' : 10,
        display:'flex', flexDirection:'column', overflow:'hidden',
        willChange: isMobileSheet ? 'transform' : undefined,
        boxShadow:'0 8px 32px rgba(0,0,0,.18)' }} ref={isMobileSheet ? memoSheetRef : null}>
      {isMobileSheet && (
        <div {...memoDragProps} style={{ ...memoDragProps.style, padding:'10px 0 4px', flexShrink:0, display:'flex', justifyContent:'center' }}>
          <div style={{ width:36, height:4, borderRadius:2, background:'rgba(0,0,0,0.12)' }}/>
        </div>
      )}

        {confirmDlg && (
          <ConfirmDialog
            message="이 메모를 삭제하시겠습니까?"
            onConfirm={doDelete}
            onCancel={() => setConfirmDlg(false)}
          />
        )}

        {/* 헤더 */}
        <div style={{ height:46, borderBottom:'0.5px solid var(--border-s)', display:'flex',
          alignItems:'center', padding:'0 14px', gap:6, flexShrink:0 }}>
          <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="제목을 입력하세요"
            style={{ flex:1, border:'none', outline:'none', fontSize:16, fontWeight:700,
              color:'var(--text-1)', background:'transparent', fontFamily:'inherit' }}/>
          <button onClick={() => setStarred(v=>!v)}
            title={starred ? '중요 해제' : '중요'}
            style={{ width:28, height:28, borderRadius:7, border:'0.5px solid var(--border-s)',
              background: starred ? '#fff8e1' : 'transparent', cursor:'pointer',
              display:'flex', alignItems:'center', justifyContent:'center', transition:'all .15s' }}>
            <Star size={13} fill={starred ? '#f59e0b' : 'none'} color={starred ? '#f59e0b' : 'var(--text-3)'}/>
          </button>
          {!isNew && (
            <Btn onClick={deleteMemo} danger title="삭제">
              <Trash2 size={13}/>
            </Btn>
          )}
          <Btn onClick={onClose} title="닫기">
            <X size={13}/>
          </Btn>
        </div>

        {/* 툴바 */}
        <div style={{ padding:'6px 12px', borderBottom:'0.5px solid var(--border-s)',
          display:'flex', alignItems:'center', gap:2, flexShrink:0, background:'var(--bg-page)' }}>
          <select style={{ height:24, border:'0.5px solid var(--border-s)', borderRadius:5,
            fontSize:11, padding:'0 5px', background:'var(--bg-surface)', color:'var(--text-2)',
            fontFamily:'inherit', cursor:'pointer' }}>
            <option>본문</option><option>제목1</option><option>제목2</option>
          </select>
          <div style={{ width:.5, height:14, background:'var(--border-s)', margin:'0 4px' }}/>
          {[['B','bold'],['I','italic'],['U','underline'],['S','strikethrough']].map(([t,_]) => (
            <button key={t} style={{ width:25, height:25, borderRadius:5, border:'none',
              background:'transparent', cursor:'pointer', fontSize:12, fontWeight:700,
              color:'var(--text-2)', fontFamily:'inherit', display:'flex', alignItems:'center', justifyContent:'center' }}>
              <span style={{ fontStyle:t==='I'?'italic':'normal', textDecoration:t==='U'?'underline':t==='S'?'line-through':'none' }}>{t}</span>
            </button>
          ))}
        </div>

        {/* [FIX 4] 폴더 선택 — dropdown(select) 방식으로 변경 */}
        <div style={{ padding:'7px 14px', borderBottom:'0.5px solid var(--border-s)',
          display:'flex', alignItems:'center', gap:8, flexShrink:0 }}>
          <span style={{ fontSize:11.5, color:'var(--text-3)', flexShrink:0 }}>폴더</span>
          {(() => {
            const selectedFolder = folders.find(f => tags.some(x => x.id === f.id || x.label === f.label))
            const cm = selectedFolder ? colorMeta(selectedFolder.colorId) : null
            return (
              <div style={{ display:'flex', alignItems:'center', gap:6, flex:1 }}>
                {/* 색상 dot */}
                {cm && (
                  <span style={{ width:8, height:8, borderRadius:'50%', background:cm.dot, flexShrink:0 }}/>
                )}
                <select
                  value={selectedFolder?.id || ''}
                  onChange={e => {
                    const val = e.target.value
                    if (!val) { setTags([]); return }
                    const f = folders.find(f => f.id === val)
                    if (f) {
                      setTags([{ id:f.id, label:f.label, name:f.label }])
                    }
                  }}
                  style={{
                    flex:1, height:28, border:'0.5px solid var(--border-s)', borderRadius:7,
                    fontSize:12.5, padding:'0 8px',
                    background: cm ? cm.cardBg : 'var(--bg-page)',
                    color: selectedFolder ? 'var(--text-1)' : 'var(--text-3)',
                    fontFamily:'inherit', cursor:'pointer', outline:'none',
                    fontWeight: selectedFolder ? 600 : 400,
                  }}>
                  <option value="">폴더 없음</option>
                  {folders.map(f => (
                    <option key={f.id} value={f.id}>{f.label}</option>
                  ))}
                </select>
              </div>
            )
          })()}
        </div>

        {/* 본문 */}
        <div style={{ flex:1, overflow:'hidden', minHeight:200 }}>
          <WysiwygEditor
            key={memo?.id||'new'}
            initialContent={content}
            onChange={v => { setContent(v); contentRef.current = v }}
            placeholder="메모를 입력하세요. #태그를 추가하면 태그별로 모아볼 수 있어요."
          />
        </div>

        {/* 첨부파일 */}
        {attachments.length > 0 && (
          <div style={{ padding:'0 14px 8px', flexShrink:0 }}>
            {attachments.map((a,i) => (
              <div key={i} style={{ display:'flex', alignItems:'center', gap:7, padding:'5px 8px',
                borderRadius:7, border:'0.5px solid var(--border-s)', marginBottom:4,
                background:'var(--bg-page)', fontSize:12 }}>
                <FileText size={11} color="var(--text-3)"/>
                <span style={{ flex:1, color:'var(--text-2)' }}>{a.fileName||a.name}</span>
                {/* [NEW 2026-12-05] 브라우저: 대화방 첨부 '열기' 와 같은 화면 안 미리보기 */}
                <PreviewOpenButton name={a.fileName||a.name} url={a.fileUrl||a.url} size={a.fileSize}
                  style={{ background:'none', border:'none', padding:0, cursor:'pointer', fontSize:11.5,
                    color:'var(--accent)', textDecoration:'underline', textUnderlineOffset:2, fontFamily:'inherit' }} />
                <a href={a.fileUrl||a.url} download style={{ color:'var(--accent)' }}><Download size={12}/></a>
                <button onClick={async () => {
                  // [FIX] DB에 저장된 첨부파일이면 API로 삭제
                  if (a.id && memo?.id) {
                    try { await http.delete(`/memos/${memo.id}/attachments/${a.id}`) } catch {}
                  }
                  setAttachments(p => p.filter((_,j) => j !== i))
                }}
                  style={{ background:'none', border:'none', cursor:'pointer', color:'var(--text-3)' }}>
                  <X size={10}/>
                </button>
              </div>
            ))}
          </div>
        )}

        {/* 푸터 */}
        <div style={{ padding:'10px 14px', borderTop:'0.5px solid var(--border-s)',
          display:'flex', gap:8, alignItems:'center', background:'var(--bg-page)', flexShrink:0 }}>
          <button onClick={save} disabled={saving}
            style={{ height:33, padding:'0 18px', border:'none', borderRadius:8,
              background:'var(--accent)', color:'#fff', fontSize:13, fontWeight:700,
              cursor: saving?'not-allowed':'pointer', fontFamily:'inherit',
              display:'flex', alignItems:'center', gap:6, opacity:saving?.7:1 }}>
            <Save size={13}/>{saving?'저장 중...':'저장'}
          </button>
          <button onClick={() => fileRef.current?.click()}
            style={{ height:33, padding:'0 12px', border:'0.5px solid var(--border-s)', borderRadius:8,
              background:'var(--bg-surface)', fontSize:12.5, color:'var(--text-2)', cursor:'pointer',
              fontFamily:'inherit', display:'flex', alignItems:'center', gap:5 }}>
            <Paperclip size={13}/> 첨부파일
          </button>
          <input ref={fileRef} type="file" style={{ display:'none' }} onChange={onFile}/>
          {!isNew && (
            <span style={{ marginLeft:'auto', fontSize:11.5, color:'var(--text-3)' }}>
              마지막 수정: {fmtShort(memo.updatedAt||memo.createdAt)}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

/* ══════════════════════════════════════════════
   메모 카드
══════════════════════════════════════════════ */
function MemoCard({ memo, selected, onClick, onDoubleClick, onStar, onDelete, onTagClick, folders = [], listView = false }) {
  const [showActions, setShowActions] = useState(false)
  const folder = getMatchedFolder(memo.tags, folders)
  const cardBg = getCardBg(memo.tags, folders)

  const ibtStyle = (danger, active) => ({
    width:24, height:24, borderRadius:5, border:'0.5px solid var(--border-s)',
    background: active ? 'var(--accent-light)' : 'var(--bg-surface)',
    color: danger ? '#b91c1c' : active ? 'var(--accent)' : 'var(--text-3)',
    display:'flex', alignItems:'center', justifyContent:'center',
    cursor:'pointer', transition:'all .12s', flexShrink:0,
  })

  // ── 목록 뷰: 가로형 1줄 ──
  if (listView) {
    return (
      <div
        onClick={() => onClick(memo)}
        onMouseEnter={() => setShowActions(true)}
        onMouseLeave={() => setShowActions(false)}
        style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 12px',
          borderRadius:8, cursor:'pointer', userSelect:'none',
          background: selected ? 'var(--list-active-bg)' : 'transparent',
          borderBottom:'0.5px solid var(--border-s)', transition:'all .12s' }}
        onMouseOver={e => { if (!selected) e.currentTarget.style.background='var(--list-hover-bg)' }}
        onMouseOut={e => { if (!selected) e.currentTarget.style.background='transparent' }}>
        {memo.isStarred && <Star size={12} fill="#f59e0b" color="#f59e0b" style={{ flexShrink:0 }}/>}
        <span style={{ fontSize:13, fontWeight:600, color:'var(--text-1)',
          overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', width:160, flexShrink:0 }}>
          {memo.title || '새 메모'}
        </span>
        <span style={{ fontSize:12, color:'var(--text-3)', flex:1, overflow:'hidden',
          textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          {memo.content?.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim() || '내용 없음'}
        </span>
        {folder && (() => {
          const cm = colorMeta(folder.colorId)
          return <span style={{ fontSize:10, padding:'2px 7px', borderRadius:8, fontWeight:600,
            background:cm.tagBg, color:cm.tagColor, flexShrink:0 }}>{folder.label}</span>
        })()}
        <span style={{ fontSize:11, color:'var(--text-4)', flexShrink:0, width:70, textAlign:'right' }}>
          {fmtShort(memo.updatedAt||memo.createdAt)}
        </span>
        {showActions && (
          <div style={{ display:'flex', gap:3, flexShrink:0 }} onClick={e=>e.stopPropagation()}>
            <button onClick={e=>{e.stopPropagation();onStar(memo)}} style={ibtStyle(false, memo.isStarred)}><Star size={11} fill={memo.isStarred?'var(--accent)':'none'}/></button>
            <button onClick={e=>{e.stopPropagation();onDelete(memo)}} style={ibtStyle(true,false)}><Trash2 size={11}/></button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      onClick={() => onClick(memo)}
      onDoubleClick={() => onDoubleClick(memo)}
      onMouseEnter={() => setShowActions(true)}
      onMouseLeave={() => setShowActions(false)}
      style={{ borderRadius:12, padding:'13px 14px', cursor:'pointer',
        display:'flex', flexDirection:'column', gap:6, minHeight:80,
        background: cardBg,
        border: selected ? '2px solid var(--accent)' : '0.5px solid var(--border-s)',
        transition:'all .15s', position:'relative', userSelect:'none' }}>

      {/* 제목 행 */}
      <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:6 }}>
        <span style={{ fontSize:13.5, fontWeight:700, color:'var(--text-1)',
          overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', flex:1 }}>
          {memo.title || '새 메모'}
        </span>
        <div style={{ display:'flex', alignItems:'center', gap:3, flexShrink:0 }}>
          {showActions ? (
            <>
              <button onClick={e=>{e.stopPropagation();onStar(memo)}} style={ibtStyle(false, memo.isStarred)} title="중요">
                <Star size={11} fill={memo.isStarred?'var(--accent)':'none'}/>
              </button>
              <button onClick={e=>{e.stopPropagation();onDelete(memo)}} style={ibtStyle(true, false)} title="삭제">
                <Trash2 size={11}/>
              </button>
            </>
          ) : (
            <>
              {memo.isStarred && <Star size={12} fill="#f59e0b" color="#f59e0b"/>}
            </>
          )}
        </div>
      </div>

      {/* 본문 미리보기 */}
      <div style={{ fontSize:12.5, color:'var(--text-3)', lineHeight:1.6, flex:1,
        overflow:'hidden', display:'-webkit-box', WebkitLineClamp:2, WebkitBoxOrient:'vertical' }}>
        {memo.content?.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim() || '내용 없음'}
      </div>

      {/* 하단: 폴더 배지 + 날짜 */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginTop:'auto', gap:6 }}>
        <div style={{ display:'flex', alignItems:'center', gap:4, flexWrap:'wrap' }}>
          {folder ? (() => {
            const cm = colorMeta(folder.colorId)
            return (
              <button onClick={e=>{e.stopPropagation(); onTagClick && onTagClick(folder)}}
                style={{ fontSize:11, padding:'2px 8px', borderRadius:8, fontWeight:700,
                  background:cm.tagBg, color:cm.tagColor, border:'none', cursor:'pointer',
                  fontFamily:'inherit', transition:'opacity .12s' }}
                title={`${folder.label} 폴더로 필터`}>
                {folder.label}
              </button>
            )
          })() : <span/>}
        </div>
        <span style={{ fontSize:11, color:'var(--text-3)', flexShrink:0 }}>
          {fmtShort(memo.updatedAt||memo.createdAt)}
        </span>
      </div>
    </div>
  )
}

/* ══════════════════════════════════════════════
   메인 MemoModal
══════════════════════════════════════════════ */
export default function MemoModal({ onClose, initialMemoId=null, initialFolderTag=null, onFoldersChanged }) {
  const { bumpMemoVersion, memoVersion } = useStore()
  const [memos,      setMemos]      = useState([])
  const [loading,    setLoading]    = useState(true)
  const [selected,   setSelected]   = useState(null)
  const [popup,      setPopup]      = useState(null)
  const [editMemo,   setEditMemo]   = useState(null)
  const [search,     setSearch]     = useState('')
  const [gridView,   setGridView]   = useState(true)
  const [activeTag,  setActiveTag]  = useState(null)
  const [starOnly,   setStarOnly]   = useState(false)
  const [folderTick, setFolderTick] = useState(0)
  // [DB] 메인 영역에서도 폴더 목록 보유 (MemoCard 색상 표시용)
  const [folders,    setFolders]    = useState([])

  const handleFoldersChanged = useCallback(() => {
    setFolderTick(v => v + 1)
    onFoldersChanged?.()
    // [DB] 폴더 변경 시 최신 목록 재로딩 (MemoCard 색상 동기화)
    fetchFolders().then(list => setFolders(list)).catch(() => {})
  }, [onFoldersChanged])

  // [DB] 초기 폴더 목록 로딩
  useEffect(() => {
    fetchFolders().then(list => setFolders(list)).catch(() => {})
  }, [])

  // [FIX 3] initialFolderTag prop 변경 시 activeTag/starOnly 즉시 동기화
  // initialFolderTag: 'starred' | { id, label } | null
  useEffect(() => {
    if (initialFolderTag === 'starred') {
      setStarOnly(true)
      setActiveTag(null)
    } else if (initialFolderTag && typeof initialFolderTag === 'object') {
      // [FIX] { id, label } 객체: label(폴더명)로 필터 — DB tags는 label로 저장됨
      setActiveTag(initialFolderTag.label)
      setStarOnly(false)
    } else if (initialFolderTag && typeof initialFolderTag === 'string') {
      // 하위 호환: 문자열 id로 전달된 경우 폴더 label로 변환 시도
      const folders = getFolders()
      const matched = folders.find(f => f.id === initialFolderTag)
      setActiveTag(matched ? matched.label : initialFolderTag)
      setStarOnly(false)
    } else {
      setActiveTag(null)
      setStarOnly(false)
    }
    setSearch('')
  }, [initialFolderTag])

  useEffect(() => {
    setLoading(true)
    http.get('/memos').then(data => {
      setMemos(Array.isArray(data) ? data : [])
      setLoading(false)
    }).catch(() => setLoading(false))
  // [버그수정] memoVersion 변경(메모 추가/수정/삭제) 시 목록 재로드
  }, [memoVersion])

  useEffect(() => {
    if (!initialMemoId) return
    const found = memos.find(m => m.id === initialMemoId)
    if (found) { setEditMemo(found); setPopup('edit') }
  }, [initialMemoId, memos])

  function openNew()       { setEditMemo(null);  setPopup('new')  }
  function openEdit(memo)  { setEditMemo(memo);  setPopup('edit') }

  function handleSaved(result) {
    if (!result) return
    if (editMemo?.id) {
      setMemos(p => p.map(m => m.id===result.id ? {...m, ...result} : m))
    } else {
      setMemos(p => [...p, result])
    }
    setPopup(null); setEditMemo(null)
  }

  function handleDeleted(id) {
    setMemos(p => p.filter(m => m.id!==id))
    setSelected(null); setPopup(null)
  }

  const filtered = memos.filter(m => {
    if (starOnly && !m.isStarred) return false
    // [FIX] activeTag는 폴더 label로 비교 (DB memo_tags.name = label과 동일)
    if (activeTag && !m.tags?.some(t =>
      t.label === activeTag || t.name === activeTag || String(t.id) === String(activeTag)
    )) return false
    if (search) {
      const q = search.toLowerCase()
      return m.title?.toLowerCase().includes(q) || m.content?.toLowerCase().includes(q)
    }
    return true
  })

  const BtnStyle = { height:28, padding:'0 11px', border:'0.5px solid var(--border-s)',
    borderRadius:7, background:'var(--bg-surface)', fontSize:12, color:'var(--text-2)',
    cursor:'pointer', fontFamily:'inherit', display:'flex', alignItems:'center', gap:4,
    transition:'all .12s' }

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', overflow:'hidden', fontFamily:'inherit', background:'#fff' }}>

      {(popup==='edit'||popup==='new') && (
        <MemoPopup
          memo={popup==='edit' ? editMemo : null}
          onClose={() => setPopup(null)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
          onFoldersChanged={handleFoldersChanged}
        />
      )}

      {/* ── 폴더명(좌) + 검색창(우) 한 줄 ── */}
      <div style={{ height:46, borderBottom:'0.5px solid var(--border-s)', display:'flex',
        alignItems:'center', padding:'0 14px', gap:10, background:'#fff', flexShrink:0 }}>
        <span style={{ fontSize:14, fontWeight:700, color:'var(--text-1)', whiteSpace:'nowrap', flexShrink:0 }}>
          {activeTag === 'starred' ? '중요' : activeTag?.label || activeTag || '전체'}
        </span>
        <span style={{ fontSize:11, color:'var(--text-4)', flexShrink:0 }}>{filtered.length}개</span>
        <div style={{ marginLeft:'auto', display:'flex', alignItems:'center', gap:6,
          padding:'5px 10px', border:'0.5px solid var(--border-s)', borderRadius:7,
          background:'var(--bg-surface)', width: window.innerWidth <= 767 ? 'auto' : 220, flex: window.innerWidth <= 767 ? 1 : undefined }}>
          <Search size={11} color="var(--text-3)" style={{ flexShrink:0 }}/>
          <input value={search} onChange={e=>setSearch(e.target.value)}
            placeholder={`${activeTag === 'starred' ? '중요' : activeTag?.label || activeTag || '전체'} 내 검색...`}
            style={{ border:'none', outline:'none', fontSize:12, color:'var(--text-1)',
              background:'transparent', width:'100%', fontFamily:'inherit' }}/>
          {search && <button onClick={() => setSearch('')} style={{ border:'none', background:'none', cursor:'pointer', color:'var(--text-3)', padding:0, lineHeight:1, fontSize:14 }}>×</button>}
        </div>
        {/* 그리드/목록 전환 */}
        <div style={{ display:'flex', gap:3, flexShrink:0 }}>
          <button onClick={() => setGridView(true)}
            style={{ width:30, height:30, borderRadius:7, border:'0.5px solid var(--border-s)',
              background: gridView ? 'var(--accent)' : 'var(--bg-surface)',
              color: gridView ? '#fff' : 'var(--text-3)',
              display:'flex', alignItems:'center', justifyContent:'center',
              cursor:'pointer', transition:'all .12s' }}
            title="그리드 보기">
            <LayoutGrid size={13}/>
          </button>
          <button onClick={() => setGridView(false)}
            style={{ width:30, height:30, borderRadius:7, border:'0.5px solid var(--border-s)',
              background: !gridView ? 'var(--accent)' : 'var(--bg-surface)',
              color: !gridView ? '#fff' : 'var(--text-3)',
              display:'flex', alignItems:'center', justifyContent:'center',
              cursor:'pointer', transition:'all .12s' }}
            title="목록 보기">
            <List size={13}/>
          </button>
        </div>
      </div>

      {/* 카드 그리드 / 목록 */}
      {loading ? (
        <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', color:'var(--text-3)' }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" style={{ animation:'spin 1s linear infinite' }}>
            <path d="M21 12a9 9 0 11-6.219-8.56"/>
          </svg>
          <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        </div>
      ) : (
        <div style={{ flex:1, overflowY:'auto', padding:14, background:'#fff',
          display: gridView ? 'grid' : 'flex',
          gridTemplateColumns: gridView ? 'repeat(3, minmax(0,1fr))' : undefined,
          flexDirection: gridView ? undefined : 'column',
          gap: gridView ? 10 : 2,
          alignContent:'start' }}>
          {filtered.map(m => (
            <MemoCard
              key={m.id + '_' + folderTick}
              memo={m}
              folders={folders}
              selected={selected?.id === m.id}
              listView={!gridView}
              onClick={(m) => { setSelected(m); openEdit(m) }}
              onDoubleClick={openEdit}
              onStar={async (memo) => {
                const next = !memo.isStarred
                setMemos(p => p.map(x => x.id===memo.id ? {...x, isStarred:next} : x))
                try {
                  await http.patch(`/memos/${memo.id}`, { isStarred: next })
                  bumpMemoVersion()
                } catch {
                  setMemos(p => p.map(x => x.id===memo.id ? {...x, isStarred:memo.isStarred} : x))
                }
              }}
              onDelete={async (memo) => {
                if (!await appConfirm('이 메모를 삭제하시겠습니까?')) return
                try {
                  await http.delete(`/memos/${memo.id}`)
                  setMemos(p => p.filter(x => x.id!==memo.id))
                  bumpMemoVersion()
                  if (selected?.id===memo.id) setSelected(null)
                } catch {}
              }}
              onTagClick={(folder) => setActiveTag(prev => prev===folder.id ? null : folder.id)}
            />
          ))}
          {/* + 새 메모 카드 */}
          <div onClick={openNew}
            style={{ borderRadius:12, padding:'13px 14px', cursor:'pointer',
              display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center',
              gap:7, minHeight:100, border:'2px dashed var(--border-s)',
              background:'transparent', color:'var(--text-4)', transition:'all .15s',
              gridColumn: gridView ? '1 / -1' : undefined }}
            onMouseEnter={e => { e.currentTarget.style.borderColor='var(--accent)'; e.currentTarget.style.color='var(--accent)'; e.currentTarget.style.background='var(--accent-light)' }}
            onMouseLeave={e => { e.currentTarget.style.borderColor='var(--border-s)'; e.currentTarget.style.color='var(--text-4)'; e.currentTarget.style.background='transparent' }}>
            <Plus size={22}/>
            <span style={{ fontSize:12.5, fontWeight:600 }}>새 메모</span>
          </div>
        </div>
      )}

      <div style={{ padding:'8px 14px', fontSize:11.5, color:'var(--text-3)',
        borderTop:'0.5px solid var(--border-s)', background:'var(--bg-page)',
        textAlign:'center', flexShrink:0 }}>
        더블클릭하면 편집 팝업이 열립니다
      </div>
    </div>
  )
}