// 경로: client/src/components/chat/FileOpenLinks.jsx
// 기능: 파일 말풍선 아래 '열기' 링크  [NEW 2026-12-01]
//   데스크톱 앱: 열기(받은 뒤 바로 열기) → 받는 중 n% → 파일 열기 · 폴더 열기
//   브라우저   : 열기 → 화면 안 미리보기(FilePreviewModal) [CHANGE 2026-12-02]. 열 수 없는 형식은 표시하지 않음
//   규칙은 utils/fileOpen.js
import { useState, useCallback } from 'react'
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

// [CHANGE 2026-12-02] 브라우저 '열기' = 화면 안 미리보기(FilePreviewModal).
//   새 탭 · Office 실행 링크로 열면 Office 가 '제한된 보기 · 콘텐츠 사용' 경고를 띄웠다(인터넷에서 온 파일 표시).
function BrowserLinks({ msg, href, action }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <div style={{ marginTop: 4, lineHeight: 1.4 }}>
      <button type="button" style={linkStyle}
        onClick={stop(() => (action.kind === 'preview' ? setOpen(true) : runBrowserOpen(action)))}
        title={action.kind === 'preview' ? '화면 안에서 미리 봅니다' : '새 탭에서 엽니다'}>
        열기
      </button>
      {open && <FilePreviewModal url={action.url} name={msg.fileName} size={msg.fileSize} onClose={close} />}
    </div>
  )
}

export default function FileOpenLinks({ msg, href }) {
  if (!msg?.id || !href || msg.isDeleted) return null
  if (isDesktopFiles()) {
    return <div style={{ marginTop: 4, lineHeight: 1.4 }}><DesktopLinks msg={msg} href={href} /></div>
  }
  const action = browserOpenAction(msg.fileName, href)
  if (!action) return null
  return <BrowserLinks msg={msg} href={href} action={action} />
}
