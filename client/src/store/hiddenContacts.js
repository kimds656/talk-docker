// ─────────────────────────────────────────────────────────────
// 주소록 "숨기기"(DELETE /contacts) 로컬 상태 관리
//
// 배경:
//   - 차단(POST /blocks)은 서버 GET /users 응답에서 관계가 제거되므로
//     새로고침 시 주소록에서 자동으로 사라진다.
//   - 숨기기(DELETE /contacts → {ok:true, hidden:true})는 "소프트 숨김"이라
//     GET /users 가 해당 사용자를 계속 반환한다. 그래서 주소록 목록에서
//     사라지지 않는 버그가 있었다.
//
// 해결:
//   숨긴 사용자 ID를 (내 계정 기준으로) localStorage 에 보관하고,
//   주소록 패널에서만 필터링한다.
//   ※ 전역 users 스토어에서는 제거하지 않는다 — 대화방 멤버 이름 등은
//     계속 표시되어야 하고, 다이얼로그 문구상 "대화방은 유지" 되어야 하기 때문.
// ─────────────────────────────────────────────────────────────
import useStore from '../store/useStore'

export const HIDDEN_CONTACTS_EVENT = 'at:hiddenContacts:changed'

const keyFor = (uid) => `at:hiddenContacts:${uid || 'anon'}`

const currentUid = () => {
  try { return useStore.getState().user?.id } catch { return null }
}

function readSet(uid) {
  try {
    const raw = localStorage.getItem(keyFor(uid))
    if (!raw) return new Set()
    const arr = JSON.parse(raw)
    return new Set(Array.isArray(arr) ? arr.map(String) : [])
  } catch {
    return new Set()
  }
}

function writeSet(uid, set) {
  try {
    localStorage.setItem(keyFor(uid), JSON.stringify([...set]))
  } catch {
    /* 저장 실패는 무시 (시크릿 모드 등) */
  }
}

/** 현재 로그인 사용자가 숨긴 연락처 ID Set 반환 */
export function getHiddenContactIds() {
  return readSet(currentUid())
}

/** 특정 ID가 숨김 상태인지 */
export function isContactHidden(id) {
  return getHiddenContactIds().has(String(id))
}

/** 연락처 숨기기 — 변경 이벤트 발행 */
export function hideContact(id) {
  const uid = currentUid()
  const set = readSet(uid)
  set.add(String(id))
  writeSet(uid, set)
  window.dispatchEvent(new CustomEvent(HIDDEN_CONTACTS_EVENT, { detail: { id: String(id) } }))
}

/** 숨김 해제 (향후 복구 UI 대비) */
export function unhideContact(id) {
  const uid = currentUid()
  const set = readSet(uid)
  set.delete(String(id))
  writeSet(uid, set)
  window.dispatchEvent(new CustomEvent(HIDDEN_CONTACTS_EVENT, { detail: { id: String(id) } }))
}
