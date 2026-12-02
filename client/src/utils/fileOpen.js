// 경로: client/src/utils/fileOpen.js
// 기능: 대화방 첨부파일 '열기'  [NEW 2026-12-01]
//
//   데스크톱 앱(talkDesktop.downloadFile 있음)
//     다운로드 → 앱이 다운로드\assetTalk\ 에 저장 → [파일 열기] [폴더 열기]
//     (열기는 앱이 받은 파일만, 메시지 ID 로만 지정. 실행 파일은 폴더 열기만)
//   브라우저  [CHANGE 2026-12-02]
//     화면 안 미리보기 창(FilePreviewModal) — 내려받지 않으므로 Office 보안 경고가 없다
//       PDF·이미지·텍스트·음성/영상 그대로, xlsx·csv·docx·pptx·hwpx 는 내용(utils/officePreview.js)
//       xls·doc·ppt 등 옛 형식은 안내 + 다운로드 + 'Office 에서 열기'(PC)
//     그 밖의 형식                → '열기' 없음 (다운로드만)
//   구버전 데스크톱 앱(브리지 없음)은 지금처럼 다운로드만.

import { useSyncExternalStore } from 'react'
import { previewKind } from '../components/chat/FilePreviewModal'

const extOf = (name) => (String(name || '').split('.').pop() || '').toLowerCase()

// 데스크톱 앱에서 '파일 열기'를 막는 형식 — file-downloads.js BLOCKED_EXT 와 같게 유지
const BLOCKED_EXT = new Set([
  'exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh',
  'msi', 'msp', 'mst', 'scr', 'hta', 'lnk', 'cpl', 'jar', 'reg', 'pif', 'application', 'gadget',
  'msc', 'url', 'inf', 'scf', 'sct', 'chm', 'appref-ms', 'diagcab', 'msix', 'appx', 'iso', 'img', 'vhd', 'vhdx',
])
// 브라우저 새 탭 보기 — svg/html 은 같은 출처에서 스크립트가 실행될 수 있어 제외
const VIEW_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'txt', 'mp4', 'webm', 'mp3', 'wav', 'm4a'])
const OFFICE_SCHEME = {
  xls: 'ms-excel', xlsx: 'ms-excel', xlsm: 'ms-excel', xlsb: 'ms-excel', csv: 'ms-excel',
  doc: 'ms-word', docx: 'ms-word', rtf: 'ms-word',
  ppt: 'ms-powerpoint', pptx: 'ms-powerpoint', pps: 'ms-powerpoint', ppsx: 'ms-powerpoint',
}

const bridge = () => (typeof window !== 'undefined' ? window.talkDesktop : null)
export const isDesktopFiles = () => typeof bridge()?.downloadFile === 'function'
const isMobileUA = () => typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')

export const canOpenDownloaded = (fileName) => !BLOCKED_EXT.has(extOf(fileName))

const absUrl = (href) => { try { return new URL(href, window.location.href).href } catch { return null } }

/** 브라우저 '열기' 방식 — { kind: 'preview'|'tab'|'office', url } | null
 *  [CHANGE 2026-12-02] 미리보기 창(FilePreviewModal)이 되는 형식은 모두 'preview'.
 *    새 탭 · Office 실행 링크는 Office '제한된 보기 · 콘텐츠 사용' 경고가 떠서 바꿨다.
 *    옛 형식(xls · doc · ppt)도 창을 열어 안내 + 다운로드 + 'Office 에서 열기' 를 보인다(PC 만). */
export function browserOpenAction(fileName, href) {
  if (!href || bridge()?.isElectron) return null   // 데스크톱 앱은 앱 방식만 사용
  const abs = absUrl(href)
  if (!abs || !/^https?:/.test(abs)) return null
  const pk = previewKind(fileName)
  if (pk && (pk !== 'none' || !isMobileUA())) return { kind: 'preview', url: abs }
  const ext = extOf(fileName)
  if (VIEW_EXT.has(ext)) return { kind: 'tab', url: abs }
  if (OFFICE_SCHEME[ext] && !isMobileUA()) return { kind: 'office', url: `${OFFICE_SCHEME[ext]}:ofv|u|${abs}` }
  return null
}

export function runBrowserOpen(action) {
  if (!action) return
  if (action.kind === 'tab') { window.open(action.url, '_blank', 'noopener,noreferrer'); return }
  const a = document.createElement('a')   // 사용자 정의 프로토콜 — 현재 페이지는 그대로
  a.href = action.url
  a.rel = 'noreferrer'
  document.body.appendChild(a); a.click(); a.remove()
}

// ── 데스크톱 앱 다운로드 상태 (메시지 ID 별) ────────────────────────
//   { status: 'downloading'|'done'|'failed', percent }
const _state = new Map()
const _subs = new Set()
const _notify = () => _subs.forEach(fn => fn())
const _set = (id, v) => { if (v) _state.set(id, v); else _state.delete(id); _notify() }

const _openAfter = new Set()   // '열기'로 시작한 다운로드 — 완료 즉시 파일 열기
let _wired = false
function wire() {
  if (_wired || !isDesktopFiles()) return
  _wired = true
  bridge().onDownloadEvent?.((d) => {
    if (!d?.msgId) return
    if (d.type === 'progress') _set(d.msgId, { status: 'downloading', percent: d.percent })
    else if (d.type === 'done') {
      _set(d.msgId, { status: 'done' })
      if (_openAfter.delete(d.msgId)) desktopOpen(d.msgId).then(r => { if (!r.ok) toastOpenError(r) })
    }
    else if (d.type === 'failed') { _openAfter.delete(d.msgId); _set(d.msgId, { status: 'failed' }) }
  })
}

// 이미 받은 파일 확인 — 화면에 그려지는 메시지들을 묶어서 한 번에 조회
const _checked = new Set()
let _queue = new Set()
let _timer = null
function queueCheck(id) {
  if (!id || _checked.has(id) || !isDesktopFiles()) return
  _checked.add(id); _queue.add(id)
  if (_timer) return
  _timer = setTimeout(async () => {
    const ids = [..._queue]; _queue = new Set(); _timer = null
    try {
      const found = await bridge().getDownloaded(ids)
      for (const id of Object.keys(found || {})) if (!_state.has(id)) _state.set(id, { status: 'done' })
      _notify()
    } catch {}
  }, 60)
}

export function useDesktopFileState(msgId) {
  wire()
  const id = msgId == null ? '' : String(msgId)
  if (id) queueCheck(id)
  return useSyncExternalStore(
    (fn) => { _subs.add(fn); return () => _subs.delete(fn) },
    () => (id ? _state.get(id) : undefined),
  )
}

/** 앱 다운로드 시작 — 실패 시 false. openAfter: 완료 즉시 파일 열기 */
export async function desktopDownload(msgId, href, fileName, { openAfter = false } = {}) {
  wire()
  const id = String(msgId || '')
  const abs = absUrl(href)
  if (!id || !abs) return false
  try {
    const r = await bridge().downloadFile(id, abs, fileName)
    if (!r?.ok) return false
    if (openAfter && canOpenDownloaded(fileName)) _openAfter.add(id)
    if (!r.already) _set(id, { status: 'downloading', percent: 0 })
    return true
  } catch { return false }
}

/** 파일 열기 / 폴더 열기 — 결과 { ok, error } (missing 이면 상태 초기화) */
export async function desktopOpen(msgId, folder = false) {
  const id = String(msgId || '')
  try {
    const r = await (folder ? bridge().showDownloaded(id) : bridge().openDownloaded(id))
    if (r?.error === 'missing') { _checked.delete(id); _set(id, null) }
    return r || { ok: false }
  } catch { return { ok: false } }
}

export function toastOpenError(r) {
  const msg = r?.error === 'blocked' ? '실행 파일은 바로 열 수 없습니다. 폴더 열기로 확인해 주세요.'
    : r?.error === 'missing' ? '받은 파일을 찾을 수 없습니다. 다시 받아 주세요.'
    : r?.error === 'download' ? '파일을 받을 수 없습니다. 잠시 후 다시 시도해 주세요.'
    : '파일을 열 수 없습니다. 연결된 프로그램을 확인해 주세요.'
  window.dispatchEvent(new CustomEvent('at:toast', { detail: { msg, type: 'error' } }))
}
