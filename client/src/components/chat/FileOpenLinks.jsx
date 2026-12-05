// 경로: client/src/components/chat/FileOpenLinks.jsx
// 기능: 파일 말풍선 아래 '열기' 링크  [NEW 2026-12-01]
//   데스크톱 앱: 열기(받은 뒤 바로 열기) → 받는 중 n% → 파일 열기 · 폴더 열기
//   브라우저   : 링크 없음 — 말풍선을 누르면 화면 안 미리보기(FilePreviewTrigger) [CHANGE 2026-12-05]
//   규칙은 utils/fileOpen.js
import { useState, useCallback, useRef } from 'react'
import FilePreviewModal from './FilePreviewModal'
import {
  isDesktopFiles, useDesktopFileState, desktopDownload, desktopOpen, toastOpenError,
  canOpenDownloaded, browserOpenAction, runBrowserOpen,
} from '../../utils/fileOpen'

const linkStyle = {
  background: 'none', border: 'none', padding: 0, cursor: 'pointer',
  fontSize: 11, color: 'var(--accent)', textDecoration: 'underline', textUnderlineOffset: 2,
}
const sep = <span style={{ color: 'var(--text-3)', margin: '0 6px', fontSize: 11 }}>·</span>
const stop = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); fn() }

function DesktopLinks({ msg, href }) {
  const st = useDesktopFileState(msg.id)
  const openable = canOpenDownloaded(msg.fileName)
  const start = (openAfter) => desktopDownload(msg.id, href, msg.fileName, { openAfter })
    .then(ok => { if (!ok) toastOpenError({ error: 'download' }) })
  const open = (folder) => desktopOpen(msg.id, folder).then(r => { if (!r.ok) toastOpenError(r) })

  if (st?.status === 'downloading') {
    return <span style={{ fontSize: 11, color: 'var(--text-3)' }}>받는 중{st.percent != null ? ` ${st.percent}%` : '…'}</span>
  }
  if (st?.status === 'done') {
    return (
      <span>
        {openable && <><button type="button" style={linkStyle} onClick={stop(() => open(false))}>파일 열기</button>{sep}</>}
        <button type="button" style={linkStyle} onClick={stop(() => open(true))}>폴더 열기</button>
      </span>
    )
  }
  if (st?.status === 'failed') {
    return (
      <span>
        <span style={{ fontSize: 11, color: '#dc2626' }}>다운로드 실패</span>{sep}
        <button type="button" style={linkStyle} onClick={stop(() => start(openable))}>다시 받기</button>
      </span>
    )
  }
  return openable
    ? <button type="button" style={linkStyle} onClick={stop(() => start(true))} title="받은 뒤 바로 엽니다">열기</button>
    : null
}

/** 파일 말풍선 자체를 누르면 열기  [NEW 2026-12-05 — 요청: 말풍선의 '열기' 링크 삭제, 첨부 클릭 시 바로 미리보기]
 *  브라우저: 미리보기 창(FilePreviewModal) — 미리볼 수 없는 형식은 기존 동작(링크 · 다운로드) 그대로.
 *  데스크톱 앱(브리지 있음 · 구버전 Electron): 아무것도 하지 않는다 — 부르는 쪽 onClick 이 먼저 돈다.
 *  as: 감쌀 태그('a' · 'div'). onClick 이 preventDefault 하면 미리보기를 열지 않는다. */
export function FilePreviewTrigger({ as: Tag = 'div', msg, href, onClick, onPointerDown, style, title, children, ...rest }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const downAt = useRef(0)
  const action = !isDesktopFiles() && msg?.id && !msg.isDeleted && href ? browserOpenAction(msg.fileName, href) : null
  const handle = (e) => {
    onClick?.(e)
    if (e.defaultPrevented || !action) return
    e.preventDefault(); e.stopPropagation()
    // 모바일 길게 누름(메뉴, 500ms) 뒤 손을 뗄 때 오는 click 은 열지 않는다
    const long = downAt.current && Date.now() - downAt.current > 450
    downAt.current = 0   // 키보드(Enter) 클릭은 누름 시각이 없다 — 지난 값이 남지 않게
    if (long) return
    if (action.kind === 'preview') setOpen(true); else runBrowserOpen(action)
  }
  return (
    <Tag {...rest} onClick={handle} onPointerDown={e => { downAt.current = Date.now(); onPointerDown?.(e) }}
      style={action ? { cursor: 'pointer', ...style } : style}
      title={title || (action?.kind === 'preview' ? '누르면 미리 봅니다' : undefined)}>
      {children}
      {open && <FilePreviewModal url={action.url} name={msg.fileName} size={msg.fileSize} onClose={close} />}
    </Tag>
  )
}

/** 메시지가 아닌 첨부(쪽지 · 메모 · 통합검색 결과)의 '열기'  [NEW 2026-12-05]
 *  브라우저: 말풍선 '열기' 와 같은 규칙(browserOpenAction) — 화면 안 미리보기 / 새 탭 / Office.
 *  데스크톱 앱 · 열 수 없는 형식: 아무것도 그리지 않는다(기존 다운로드 그대로 — 앱 다운로드는 메시지 ID 가 있어야 함).
 *  children 을 주면 그것을 단추 안에, 없으면 '열기' 글자. */
export function PreviewOpenButton({ name, url, size, style, title, children }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const action = url ? browserOpenAction(name, url) : null
  if (!action) return null
  return (
    <>
      <button type="button" style={style || linkStyle}
        onClick={stop(() => (action.kind === 'preview' ? setOpen(true) : runBrowserOpen(action)))}
        title={title || (action.kind === 'preview' ? '화면 안에서 미리 봅니다' : '새 탭에서 엽니다')}>
        {children || '열기'}
      </button>
      {open && <FilePreviewModal url={action.url} name={name} size={size} onClose={close} />}
    </>
  )
}

export default function FileOpenLinks({ msg, href }) {
  if (!msg?.id || !href || msg.isDeleted) return null
  if (isDesktopFiles()) {
    return <div style={{ marginTop: 4, lineHeight: 1.4 }}><DesktopLinks msg={msg} href={href} /></div>
  }
  return null   // [CHANGE 2026-12-05] 브라우저: '열기' 링크 없음 — 말풍선을 누르면 미리보기(FilePreviewTrigger)
}
