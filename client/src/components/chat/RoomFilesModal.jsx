// 경로: client/src/components/chat/RoomFilesModal.jsx
// 기능: 채팅방에 첨부된 파일 목록 (사진/동영상 제외) 표시.
//
// 적용 시점: 2026-05-17
//
// 동작:
//   1. GET /rooms/:roomId/files 호출
//   2. 확장자 기준으로 미디어가 아닌 것만 표시 (pdf, docx, xlsx, zip 등)
//   3. 검색 (q 파라미터) 지원
//   4. 각 행에 파일 아이콘 + 이름 + 크기 + 등록자 + 등록일시
//   5. 클릭 시 다운로드
//
// Props:
//   - roomId: 채팅방 ID
//   - onClose: 모달 닫기

import { useState, useEffect, useMemo } from 'react'
import http from '../../api'

const IMG_EXT = ['jpg','jpeg','png','gif','webp','heic','heif','bmp','svg']
const VID_EXT = ['mp4','mov','webm','m4v','avi','mkv']

function getExt(name='') {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i+1).toLowerCase() : ''
}
function isMedia(name) {
  const e = getExt(name)
  return IMG_EXT.includes(e) || VID_EXT.includes(e)
}

function formatBytes(b) {
  if (!b) return ''
  if (b < 1024) return `${b}B`
  if (b < 1024 * 1024) return `${(b/1024).toFixed(1)}KB`
  if (b < 1024 * 1024 * 1024) return `${(b/(1024*1024)).toFixed(1)}MB`
  return `${(b/(1024*1024*1024)).toFixed(2)}GB`
}

function formatDateTime(iso) {
  try {
    const d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    const h = String(d.getHours()).padStart(2, '0')
    const mi = String(d.getMinutes()).padStart(2, '0')
    return `${y}-${m}-${day} ${h}:${mi}`
  } catch (_) {
    return ''
  }
}

// 파일 종류별 아이콘 + 색상
function getFileTypeInfo(name) {
  const ext = getExt(name)
  if (['pdf'].includes(ext))                      return { label: 'PDF',   bg: '#FEE2E2', color: '#DC2626' }
  if (['doc','docx'].includes(ext))               return { label: 'DOC',   bg: '#DBEAFE', color: '#2563EB' }
  if (['xls','xlsx','csv'].includes(ext))         return { label: 'XLS',   bg: '#DCFCE7', color: '#16A34A' }
  if (['ppt','pptx'].includes(ext))               return { label: 'PPT',   bg: '#FED7AA', color: '#EA580C' }
  if (['zip','rar','7z','tar','gz'].includes(ext)) return { label: 'ZIP',   bg: '#F3E8FF', color: '#7C3AED' }
  if (['txt','rtf','md'].includes(ext))           return { label: 'TXT',   bg: '#F1F4F7', color: '#5A7A9A' }
  if (['hwp','hwpx'].includes(ext))               return { label: 'HWP',   bg: '#E0F2FE', color: '#0284C7' }
  if (['mp3','wav','m4a','aac','flac'].includes(ext)) return { label: 'AUDIO', bg: '#FEF3C7', color: '#A16207' }
  return { label: ext.toUpperCase() || 'FILE', bg: '#F1F4F7', color: '#5A7A9A' }
}

export default function RoomFilesModal({ roomId, onClose }) {
  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState([])
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        setLoading(true)
        const res = await http.get(`/rooms/${roomId}/files`)
        const all = Array.isArray(res?.data) ? res.data : []
        // 미디어가 아닌 것만 — 일반 파일
        const files = all.filter(it => !isMedia(it.fileName))
        if (!cancelled) {
          setItems(files)
          setLoading(false)
        }
      } catch (e) {
        if (!cancelled) {
          setError(e?.response?.data?.error || '불러오기 실패')
          setLoading(false)
        }
      }
    }
    load()
    return () => { cancelled = true }
  }, [roomId])

  // ESC 닫기
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  // 검색 필터
  const filtered = useMemo(() => {
    if (!query.trim()) return items
    const q = query.trim().toLowerCase()
    return items.filter(it =>
      (it.fileName || '').toLowerCase().includes(q) ||
      (it.senderName || '').toLowerCase().includes(q)
    )
  }, [items, query])

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      background: 'rgba(0,0,0,0.5)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: 'min(720px, 92vw)',
          maxHeight: '85vh',
          background: 'var(--bg-surface, #fff)',
          borderRadius: 12,
          overflow: 'hidden',
          display: 'flex', flexDirection: 'column',
          boxShadow: '0 12px 40px rgba(0,0,0,0.25)',
        }}
      >
        {/* 헤더 */}
        <div style={{
          height: 52, padding: '0 16px',
          borderBottom: '0.5px solid var(--border, #E5E8EB)',
          display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#A16207" strokeWidth="2" strokeLinecap="round">
            <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
          </svg>
          <div style={{ flex: 1, fontSize: 15, fontWeight: 600, color: 'var(--text-1)' }}>
            파일
            {!loading && items.length > 0 && (
              <span style={{ fontSize: 12, color: 'var(--text-3)', fontWeight: 400, marginLeft: 6 }}>
                {filtered.length}{filtered.length !== items.length ? `/${items.length}` : ''}개
              </span>
            )}
          </div>
          <button onClick={onClose} title="닫기"
            style={{
              border: 'none', background: 'none', cursor: 'pointer',
              width: 32, height: 32, borderRadius: 6,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'var(--text-2)',
            }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--list-hover-bg, rgba(0,0,0,0.04))'}
            onMouseLeave={e => e.currentTarget.style.background = 'none'}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* 검색 바 */}
        {items.length > 0 && (
          <div style={{
            padding: '10px 16px',
            borderBottom: '0.5px solid var(--border, #E5E8EB)',
          }}>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8,
              background: 'var(--bg-page, #F8FAFB)',
              borderRadius: 8, padding: '7px 12px',
            }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
              <input
                type="text"
                placeholder="파일명 · 등록자 검색"
                value={query}
                onChange={e => setQuery(e.target.value)}
                style={{
                  flex: 1, border: 'none', background: 'none', outline: 'none',
                  fontSize: 13, color: 'var(--text-1)', fontFamily: 'inherit',
                }}
              />
              {query && (
                <button onClick={() => setQuery('')}
                  style={{
                    border: 'none', background: 'none', cursor: 'pointer',
                    color: 'var(--text-3)', fontSize: 14,
                  }}>×</button>
              )}
            </div>
          </div>
        )}

        {/* 본문 */}
        <div style={{ flex: 1, overflowY: 'auto', background: 'var(--bg-page, #F8FAFB)' }}>

          {loading && (
            <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-3)' }}>
              불러오는 중...
            </div>
          )}

          {error && (
            <div style={{ textAlign: 'center', padding: '40px 0', color: '#DC2626' }}>
              {error}
            </div>
          )}

          {!loading && !error && items.length === 0 && (
            <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--text-3)' }}>
              <div style={{ fontSize: 36, marginBottom: 12, opacity: 0.4 }}>📁</div>
              <div style={{ fontSize: 13 }}>아직 첨부된 파일이 없습니다</div>
            </div>
          )}

          {!loading && !error && items.length > 0 && filtered.length === 0 && (
            <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--text-3)', fontSize: 13 }}>
              검색 결과가 없습니다
            </div>
          )}

          {!loading && !error && filtered.length > 0 && (
            <div>
              {filtered.map(item => <FileRow key={item.id} item={item} />)}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── 파일 행 ────────────────────────────────────────────
function FileRow({ item }) {
  const info = getFileTypeInfo(item.fileName)
  return (
    <a href={item.fileUrl} download={item.fileName} target="_blank" rel="noopener noreferrer"
      style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '12px 16px',
        textDecoration: 'none', color: 'inherit',
        borderBottom: '0.5px solid rgba(0,0,0,0.04)',
        transition: 'background 0.1s',
      }}
      onMouseEnter={e => e.currentTarget.style.background = 'var(--list-hover-bg, rgba(0,0,0,0.04))'}
      onMouseLeave={e => e.currentTarget.style.background = 'none'}
    >
      {/* 아이콘 */}
      <div style={{
        width: 44, height: 44, borderRadius: 8,
        background: info.bg, color: info.color,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
        fontSize: 10, fontWeight: 700, letterSpacing: '0.3px',
      }}>
        {info.label}
      </div>

      {/* 정보 */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontSize: 13.5, fontWeight: 500, color: 'var(--text-1)',
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          marginBottom: 3,
        }}>
          {item.fileName || '파일'}
        </div>
        <div style={{
          display: 'flex', gap: 8, alignItems: 'center',
          fontSize: 11, color: 'var(--text-3)',
        }}>
          <span style={{ fontWeight: 500 }}>{item.senderName || '알 수 없음'}</span>
          <span style={{ opacity: 0.5 }}>·</span>
          <span>{formatDateTime(item.createdAt)}</span>
          {item.fileSize && (
            <>
              <span style={{ opacity: 0.5 }}>·</span>
              <span>{formatBytes(item.fileSize)}</span>
            </>
          )}
        </div>
      </div>

      {/* 다운로드 아이콘 */}
      <div style={{
        color: 'var(--text-3)', flexShrink: 0,
      }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
          <polyline points="7 10 12 15 17 10"/>
          <line x1="12" y1="15" x2="12" y2="3"/>
        </svg>
      </div>
    </a>
  )
}
