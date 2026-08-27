// 경로: client/src/components/ui/WysiwygEditor.jsx
// [FEATURE] 공통 WYSIWYG 에디터 — 채팅 InputBar / 메모 MemoModal 공유 컴포넌트
// [BUG FIX 1] 커서 첫줄 이동 — 초기 마운트(useEffect)에서만 innerHTML 세팅
// [BUG FIX 2] 정렬/목차 안 됨 — execCommand를 document 전역 대신 에디터에 포커스 후 실행,
//             정렬은 justifyLeft/Center/Right execCommand 사용
//             목차는 insertOrderedList/insertUnorderedList execCommand 사용
//             단, 에디터가 포커스를 잃지 않도록 savedRange로 selection 복원 후 실행
// [BUG FIX 3] 체크박스 클릭 시 자동 개행 — wrapper 삽입 후 커서를 wrapper 내부 span으로만 이동,
//             range.setStartAfter(wrapper) 제거
// [BUG FIX 4] Ctrl+Z — 네이티브 undo 허용

import { useEffect, useRef, useImperativeHandle, forwardRef, useState } from 'react'
import { AlignLeft, AlignCenter, List } from 'lucide-react'

const TB = {
  width:26, height:24, borderRadius:6, cursor:'pointer',
  background:'none', border:'1px solid #dce1e8', color:'#4e5f72',
  display:'flex', alignItems:'center', justifyContent:'center',
  fontSize:11, fontWeight:700, flexShrink:0,
}


// ── WysiwygEditor ────────────────────────────────────────────────
const WysiwygEditor = forwardRef(function WysiwygEditor({
  initialContent = '',
  onChange,
  onSubmit,
  submitOnEnter = false,
  submitOnCtrlEnter = false,
  placeholder = '내용을 입력하세요...',
  minHeight = 80,
  maxHeight = 300,
  editorStyle = {},
  showToolbar = true,
  toolbarPosition = 'top',   // 'top' | 'bottom'
  onEditorDrop = null,       // 파일 드롭 위임
  onEditorPaste = null,      // 이미지 붙여넣기 위임
}, ref) {
  const editorRef   = useRef(null)
  const isComposing = useRef(false)
  const savedRange  = useRef(null)   // 툴바 클릭 전 selection 저장
  const [isEmpty, setIsEmpty] = useState(!initialContent)

  useImperativeHandle(ref, () => ({
    getHTML: () => editorRef.current?.innerHTML || '',
    getText: () => editorRef.current?.innerText || '',
    isEmpty: () => !(editorRef.current?.innerText || '').trim(),
    clear:   () => {
      if (!editorRef.current) return
      editorRef.current.innerHTML = ''
      setIsEmpty(true)
      onChange?.('')
    },
    focus: () => editorRef.current?.focus(),
  }))

  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    el.innerHTML = initialContent || ''
    setIsEmpty(!(initialContent || '').trim())
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const triggerChange = () => {
    const el = editorRef.current
    if (!el) return
    setIsEmpty(!(el.innerText || '').trim())
    onChange?.(el.innerHTML || '')
  }

  // selection 저장 — 에디터에서 포커스 이탈 직전 시점(onBlur)에 저장
  const saveRange = () => {
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0) {
      // 저장된 range가 에디터 내부인지 확인
      const range = sel.getRangeAt(0)
      if (editorRef.current?.contains(range.commonAncestorContainer)) {
        savedRange.current = range.cloneRange()
      }
    }
  }

  // [BUG FIX 2] 툴바 버튼 핸들러
  // onMouseDown + preventDefault 로 에디터 blur 방지 →
  // 단, blur가 이미 발생한 경우 savedRange로 selection 복원 후 execCommand 실행
  const tb = (fn) => (e) => {
    e.preventDefault()
    const el = editorRef.current
    if (!el) return

    // setTimeout(0) 안에서 focus + selection 복원 + execCommand 순서 보장
    // (focus()를 밖에 두면 setTimeout 시점에 이미 blur 재발생 가능)
    setTimeout(() => {
      el.focus()
      const sel = window.getSelection()
      if (savedRange.current && sel) {
        // selection이 에디터 밖이거나 없으면 savedRange 복원
        if (!sel.rangeCount || !el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          sel.removeAllRanges()
          sel.addRange(savedRange.current.cloneRange())
        }
      } else if (savedRange.current && sel) {
        sel.removeAllRanges()
        sel.addRange(savedRange.current.cloneRange())
      }
      fn(savedRange.current)
      triggerChange()
    }, 0)
  }

  const fmt = (cmd, val = null) => document.execCommand(cmd, false, val)

  // 정렬 — execCommand('justifyXxx')가 contentEditable에서 불안정하므로 CSS 직접 적용
  const applyAlign = (align) => {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return
    const range = sel.getRangeAt(0)
    // 현재 커서가 속한 블록 요소 찾기
    let node = range.commonAncestorContainer
    if (node.nodeType === 3) node = node.parentElement  // text node → element
    // 에디터 루트까지 올라가며 블록 요소 찾기
    const editor = editorRef.current
    while (node && node !== editor) {
      const display = window.getComputedStyle(node).display
      if (display === 'block' || display === 'list-item' || display === 'flex') {
        node.style.textAlign = align
        return
      }
      node = node.parentElement
    }
    // 루트(editor)까지 올라왔으면 editor 자체에 적용
    if (editor) editor.style.textAlign = align
  }

  const handleKeyDown = (e) => {
    // [FIX 2026-04-24] IME 조합 중(한글 등) Enter 입력 시 마지막 글자 깨짐 방지
    //   3중 체크 — isComposing ref / nativeEvent.isComposing / keyCode 229 (Android WebView fallback)
    const composing = isComposing.current
      || e.nativeEvent?.isComposing
      || e.keyCode === 229

    if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'y')) {
      requestAnimationFrame(triggerChange)
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      fmt('insertHTML', '&nbsp;&nbsp;&nbsp;&nbsp;')
      return
    }
    if (e.key === 'Enter' && onSubmit && !composing) {
      if (submitOnEnter && !e.shiftKey)                  { e.preventDefault(); onSubmit(); return }
      if (submitOnCtrlEnter && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSubmit(); return }
    }
  }

  const toolbarEl = showToolbar ? (
    <div style={{
      display:'flex', alignItems:'center', gap:4,
      padding:'5px 10px',
      borderBottom: toolbarPosition === 'top'    ? '1px solid #edf0f4' : 'none',
      borderTop:    toolbarPosition === 'bottom' ? '1px solid #edf0f4' : 'none',
      background:'#fafbfc', flexWrap:'wrap', flexShrink:0,
    }}>
      {/* 서식 */}
      <button style={{ ...TB, fontWeight:700 }}
        onMouseDown={tb(() => fmt('bold'))}          title="굵게 (Ctrl+B)">B</button>
      <button style={{ ...TB, fontStyle:'italic' }}
        onMouseDown={tb(() => fmt('italic'))}        title="기울임 (Ctrl+I)">I</button>
      <button style={{ ...TB, textDecoration:'underline' }}
        onMouseDown={tb(() => fmt('underline'))}     title="밑줄 (Ctrl+U)">U</button>
      <button style={{ ...TB, textDecoration:'line-through', fontWeight:400 }}
        onMouseDown={tb(() => fmt('strikeThrough'))} title="취소선">S</button>

      <div style={{ width:1, height:16, background:'#dce1e8', margin:'0 2px' }} />

      <button style={TB} onMouseDown={tb(() => applyAlign('left'))}   title="왼쪽 정렬"><AlignLeft size={11} /></button>
      <button style={TB} onMouseDown={tb(() => applyAlign('center'))} title="가운데 정렬"><AlignCenter size={11} /></button>
      <button style={TB} onMouseDown={tb(() => applyAlign('right'))}  title="오른쪽 정렬">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <line x1="3" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="6" y1="18" x2="21" y2="18"/>
        </svg>
      </button>

      <div style={{ width:1, height:16, background:'#dce1e8', margin:'0 2px' }} />

      <button style={TB} onMouseDown={tb(() => fmt('insertUnorderedList'))} title="글머리 기호"><List size={11} /></button>
      <button style={TB} onMouseDown={tb(() => fmt('insertOrderedList'))} title="번호 목록">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <line x1="10" y1="6"  x2="21" y2="6"/>
          <line x1="10" y1="12" x2="21" y2="12"/>
          <line x1="10" y1="18" x2="21" y2="18"/>
          <text x="1.5" y="8"  fontSize="6.5" fill="currentColor" stroke="none">1</text>
          <text x="1.5" y="14" fontSize="6.5" fill="currentColor" stroke="none">2</text>
          <text x="1.5" y="20" fontSize="6.5" fill="currentColor" stroke="none">3</text>
        </svg>
      </button>

      <div style={{ width:1, height:16, background:'#dce1e8', margin:'0 2px' }} />

      <button style={TB} onMouseDown={tb(() => fmt('undo'))} title="실행 취소 (Ctrl+Z)">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="M3 7v6h6"/><path d="M3 13C5 8 9 5 14 5a9 9 0 0 1 9 9"/>
        </svg>
      </button>
      <button style={TB} onMouseDown={tb(() => fmt('redo'))} title="다시 실행 (Ctrl+Y)">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="M21 7v6h-6"/><path d="M21 13C19 8 15 5 10 5a9 9 0 0 0-9 9"/>
        </svg>
      </button>
    </div>
  ) : null

  return (
    <div style={{ display:'flex', flexDirection:'column', width:'100%', flex: editorStyle.flex || undefined }}>

      {/* 툴바 — top */}
      {toolbarPosition === 'top' && toolbarEl}

      {/* 에디터 */}
      <div style={{ position:'relative', flex: editorStyle.flex || 'none' }}>
        {isEmpty && (
          <div style={{
            position:'absolute', top:0, left:0, right:0,
            padding:'10px 14px', fontSize:13, color:'#9ca3af',
            lineHeight:1.8, pointerEvents:'none', userSelect:'none',
          }}>
            {placeholder}
          </div>
        )}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={() => { if (!isComposing.current) triggerChange() }}
          onCompositionStart={() => { isComposing.current = true }}
          onCompositionEnd={() => { isComposing.current = false; triggerChange() }}
          onKeyDown={handleKeyDown}
          onKeyUp={saveRange}
          onMouseUp={saveRange}
          onBlur={saveRange}
          onDrop={onEditorDrop ? (e) => {
            if (e.dataTransfer?.files?.length) { e.preventDefault(); onEditorDrop(e) }
          } : undefined}
          onPaste={onEditorPaste ? (e) => {
            const hasImg = Array.from(e.clipboardData?.items||[]).some(i=>i.type.startsWith('image/'))
            if (hasImg) onEditorPaste(e)
          } : undefined}
          style={{
            minHeight, maxHeight, overflowY:'auto',
            padding:'10px 14px', fontSize:13, color:'#1a2433',
            lineHeight:1.8, outline:'none', wordBreak:'break-word',
            ...editorStyle,
          }}
        />
      </div>

      {/* 툴바 — bottom */}
      {toolbarPosition === 'bottom' && toolbarEl}

    </div>
  )
})

export default WysiwygEditor