// 경로: client/src/utils/favorites.js
// 기능: 주소록·대화목록·채팅창 3곳에서 공유하는 통합 즐겨찾기
//   데이터:
//     users: Set<userId>  — 1:1 상대 (= 주소록 즐겨찾기 = 1:1 대화방 즐겨찾기)
//     rooms: Set<roomId>  — 그룹방
//   변경 시 'at:favoritesChanged' 이벤트로 모든 구독자에게 즉시 동기화
//   (다른 탭에서 변경된 경우는 storage 이벤트로 동기화)
//
// [FIX 2026-04-28] 기존 at_contact_favorites + at_starred_* 분리 시스템 통합
//   - 동일인 중복 노출 방지 (uid 단일 Set)
//   - 토글 즉시 모든 패널 동기화
//   - 1:1 방 즐겨찾기 ⟷ 그 사람 즐겨찾기 자동 일치

import { useEffect, useState, useCallback } from 'react'

const KEY = 'at_favorites_v2'
const EVT = 'at:favoritesChanged'

// ── 저장/조회 ────────────────────────────────────────────
function load() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || '{}')
    return {
      users: new Set(Array.isArray(data.users) ? data.users : []),
      rooms: new Set(Array.isArray(data.rooms) ? data.rooms : []),
    }
  } catch {
    return { users: new Set(), rooms: new Set() }
  }
}

function save(favs) {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      users: [...favs.users],
      rooms: [...favs.rooms],
    }))
  } catch {}
  // 같은 탭의 다른 컴포넌트들에게 통보 (storage 이벤트는 같은 탭에선 발화 안 함)
  window.dispatchEvent(new CustomEvent(EVT))
}

// ── 1회성 마이그레이션 — 기존 키 → 통합 키 ───────────────
function migrate() {
  try {
    if (localStorage.getItem(KEY)) return  // 이미 마이그됨
    const favs = { users: new Set(), rooms: new Set() }
    // (1) 기존 주소록 즐겨찾기
    try {
      const arr = JSON.parse(localStorage.getItem('at_contact_favorites') || '[]')
      if (Array.isArray(arr)) arr.forEach(uid => uid && favs.users.add(uid))
    } catch {}
    // (2) 기존 채팅창 즐겨찾기 (at_starred_<roomId>)
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (!k || !k.startsWith('at_starred_')) continue
      try {
        if (JSON.parse(localStorage.getItem(k) || 'false')) {
          favs.rooms.add(k.slice('at_starred_'.length))
        }
      } catch {}
    }
    save(favs)
  } catch {}
}
migrate()

// ── 외부 API ─────────────────────────────────────────────
export function getFavorites() { return load() }

export function toggleFavoriteUser(uid) {
  if (!uid) return
  const favs = load()
  if (favs.users.has(uid)) favs.users.delete(uid)
  else favs.users.add(uid)
  save(favs)
}

export function toggleFavoriteRoom(rid) {
  if (!rid) return
  const favs = load()
  if (favs.rooms.has(rid)) favs.rooms.delete(rid)
  else favs.rooms.add(rid)
  save(favs)
}

// 방 단위 헬퍼 — 1:1 방은 상대 userId 로, 그룹방은 roomId 로 저장됨
export function isRoomFavorited(room, currentUserId, favs) {
  if (!room) return false
  if (favs.rooms.has(room.id)) return true
  if (room.type === 'direct') {
    const otherId = (room.members || []).find(m => m !== currentUserId)
    return otherId && favs.users.has(otherId)
  }
  return false
}

export function toggleRoomFavorite(room, currentUserId) {
  if (!room) return
  if (room.type === 'direct') {
    const otherId = (room.members || []).find(m => m !== currentUserId)
    if (otherId) toggleFavoriteUser(otherId)
  } else {
    toggleFavoriteRoom(room.id)
  }
}

// ── React 훅 ─────────────────────────────────────────────
export function useFavorites() {
  const [favs, setFavs] = useState(load)
  useEffect(() => {
    const sync   = () => setFavs(load())
    const onStorage = (e) => { if (e.key === KEY) setFavs(load()) }
    window.addEventListener(EVT, sync)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(EVT, sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return favs
}
