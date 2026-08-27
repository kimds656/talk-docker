// memoFolders.js v2 — 서버 DB 기반 폴더 관리
// localStorage 방식 완전 폐기 → GET/POST/PUT/DELETE /api/memo-folders

import http from '../api'

export const FOLDER_COLORS = [
  { id: 'yellow', hex: '#F5C518', label: '노란색' },
  { id: 'lime',   hex: '#8BC34A', label: '연두색' },
  { id: 'green',  hex: '#4CAF50', label: '초록색' },
  { id: 'teal',   hex: '#009688', label: '청록색' },
  { id: 'cyan',   hex: '#00BCD4', label: '하늘색' },
  { id: 'blue',   hex: '#2196F3', label: '파란색' },
  { id: 'purple', hex: '#9C27B0', label: '보라색' },
  { id: 'pink',   hex: '#E91E63', label: '분홍색' },
  { id: 'gray',   hex: '#9E9E9E', label: '회색'   },
  { id: 'dark',   hex: '#607D8B', label: '진회색' },
]

export function colorMeta(colorId) {
  const c = FOLDER_COLORS.find(f => f.id === colorId) || FOLDER_COLORS[0]
  return {
    dot:      c.hex,
    cardBg:   c.hex + '18',
    tagBg:    c.hex,
    tagColor: '#fff',
  }
}

// ── 서버 API 기반 CRUD ───────────────────────────────────────────

/** 폴더 목록 조회 (서버에서 가져옴, 최초 접근 시 기본 폴더 자동 생성) */
export async function fetchFolders() {
  try {
    const data = await http.get('/memo-folders')
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

/** 폴더 추가 */
export async function addFolder(label, colorId) {
  const result = await http.post('/memo-folders', { name: label.trim(), colorId })
  return result
}

/** 폴더 수정 */
export async function updateFolder(id, label, colorId) {
  const result = await http.put(`/memo-folders/${id}`, { name: label.trim(), colorId })
  return result
}

/** 폴더 삭제 */
export async function deleteFolder(id) {
  await http.delete(`/memo-folders/${id}`)
}

// ── 하위 호환: localStorage 방식 함수들 (더 이상 사용 안함, 호환성 유지) ───
export function getFolders() {
  console.warn('[memoFolders] getFolders()는 deprecated. fetchFolders()를 사용하세요.')
  return []
}
export function saveFolders() {}