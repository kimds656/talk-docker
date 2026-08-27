// 경로: client/src/components/chat/RoomMediaModal.jsx
// 기능: 채팅방에 첨부된 사진/동영상 목록을 그리드로 표시.
//
// 적용 시점: 2026-05-17
//
// 동작:
//   1. GET /rooms/:roomId/files 호출
//   2. 확장자 기준으로 이미지(jpg/png/gif/webp/heic 등) + 영상(mp4/mov/webm) 만 필터링
//   3. 그리드 (3컬럼) + 등록일시/등록자 오버레이
//   4. 클릭하면 풀스크린 뷰어 (lightbox)
//
// Props:
//   - roomId: 채팅방 ID
//   - onClose: 모달 닫기

import { useState, useEffect } from 'react'
import http from '../../api'

const IMG_EXT = ['jpg','jpeg','png','gif','webp','heic','heif','bmp','svg']
const VID_EXT = ['mp4','mov','webm','m4v','avi','mkv']

function getExt(name='') {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i+1).toLowerCase() : ''
}
function isImage(name) { return IMG_EXT.includes(getExt(name)) }
function isVideo(name) { return VID_EXT.includes(getExt(name)) }
function isMedia(name) { return isImage(name) || isVideo(name) }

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

export default function RoomMediaModal({ roomId, onClose }) {
  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState([])
  const [error, setError] = useState(null)
  const [viewer, setViewer] = useState(null)  // 클릭한 미디어 (lightbox)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        setLoading(true)
        const res = await http.get(`/rooms/${roomId}/files`)
        const all = Array.isArray(res?.data) ? res.data : []
        const media = all.filter(it => isMedia(it.fileName))
        if (!cancelled) {
          setItems(media)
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
    const h = (e) => {
      if (e.key === 'Escape') {
        if (viewer) setViewer(null)
        else onClose?.()
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose, viewer])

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
          width: 'min(800px, 92vw)',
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
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round">
            <rect x="3" y="3" width="18" height="18" rx="2"/>
            <circle cx="8.5" cy="8.5" r="1.5"/>
            <polyline points="21 15 16 10 5 21"/>
          </svg>
          <div style={{ flex: 1, fontSize: 15, fontWeight: 600, color: 'var(--text-1)' }}>
            사진/동영상
            {!loading && items.length > 0 && (
              <span style={{ fontSize: 12, color: 'var(--text-3)', fontWeight: 400, marginLeft: 6 }}>
                {items.length}개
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

        {/* 본문 */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 16, background: 'var(--bg-page, #F8FAFB)' }}>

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
              <div style={{ fontSize: 36, marginBottom: 12, opacity: 0.4 }}>🖼</div>
              <div style={{ fontSize: 13 }}>아직 첨부된 사진/동영상이 없습니다</div>
            </div>
          )}

          {!loading && !error && items.length > 0 && (
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
              gap: 10,
            }}>
              {items.map(item => (
                <MediaTile key={item.id} item={item} onClick={() => setViewer(item)} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 풀스크린 뷰어 (lightbox) */}
      {viewer && (
        <div
          onClick={() => setViewer(null)}
          style={{
            position: 'fixed', inset: 0, zIndex: 10000,
            background: 'rgba(0,0,0,0.92)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 40,
          }}
        >
          {/* 닫기 버튼 */}
          <button onClick={(e) => { e.stopPropagation(); setViewer(null) }}
            style={{
              position: 'absolute', top: 16, right: 16,
              border: 'none', background: 'rgba(255,255,255,0.15)', color: '#fff',
              width: 36, height: 36, borderRadius: '50%', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>

          {/* 미디어 본체 */}
          <div onClick={e => e.stopPropagation()} style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16,
            maxWidth: '90vw', maxHeight: '90vh',
          }}>
            {isVideo(viewer.fileName) ? (
              <video controls autoPlay src={viewer.fileUrl}
                style={{ maxWidth: '100%', maxHeight: '78vh', borderRadius: 8 }} />
            ) : (
              <img src={viewer.fileUrl} alt={viewer.fileName}
                style={{ maxWidth: '100%', maxHeight: '78vh', borderRadius: 8, objectFit: 'contain' }} />
            )}

            {/* 메타 정보 */}
            <div style={{
              background: 'rgba(0,0,0,0.6)', padding: '10px 16px', borderRadius: 8,
              color: '#fff', fontSize: 12, display: 'flex', gap: 16, alignItems: 'center',
            }}>
              <span style={{ fontWeight: 500 }}>{viewer.senderName || '알 수 없음'}</span>
              <span style={{ opacity: 0.7 }}>{formatDateTime(viewer.createdAt)}</span>
              {viewer.fileSize && <span style={{ opacity: 0.7 }}>{formatBytes(viewer.fileSize)}</span>}
              <a href={viewer.fileUrl} download={viewer.fileName}
                style={{ color: '#60A5FA', textDecoration: 'none' }}
                onClick={e => e.stopPropagation()}>
                다운로드
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── 미디어 타일 ────────────────────────────────────────
function MediaTile({ item, onClick }) {
  const isVid = isVideo(item.fileName)
  return (
    <div
      onClick={onClick}
      style={{
        position: 'relative',
        aspectRatio: '1 / 1',
        background: '#000',
        borderRadius: 8,
        overflow: 'hidden',
        cursor: 'pointer',
        transition: 'transform 0.15s',
      }}
      onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.02)'}
      onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
    >
      {isVid ? (
        <>
          <video src={item.fileUrl}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            preload="metadata" muted playsInline />
          <div style={{
            position: 'absolute', top: '50%', left: '50%',
            transform: 'translate(-50%, -50%)',
            width: 42, height: 42, borderRadius: '50%',
            background: 'rgba(0,0,0,0.55)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: '#fff',
            pointerEvents: 'none',
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
              <polygon points="6 4 20 12 6 20"/>
            </svg>
          </div>
        </>
      ) : (
        <img src={item.fileUrl} alt={item.fileName} loading="lazy"
          style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      )}

      {/* 하단 메타 오버레이 */}
      <div style={{
        position: 'absolute', bottom: 0, left: 0, right: 0,
        padding: '20px 8px 6px',
        background: 'linear-gradient(to top, rgba(0,0,0,0.75), rgba(0,0,0,0))',
        color: '#fff',
      }}>
        <div style={{
          fontSize: 10.5, fontWeight: 500,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>{item.senderName || '알 수 없음'}</div>
        <div style={{ fontSize: 9.5, opacity: 0.85 }}>
          {formatDateTime(item.createdAt)}
        </div>
      </div>
    </div>
  )
}
