// ─────────────────────────────────────────────────────────────
// 주소록 "협업 N(신규)" 뱃지 제거용 — 사용자가 상호작용한 연락처 ID 보존
//
// 정책:
//   - 협업 연락처가 주소록에 추가되면 행에 N(신규) 뱃지가 표시된다.
//   - 다음 중 하나가 발생하면 해당 연락처를 "확인함"으로 기록하여 N 에서 제외:
//       ① 대상과 1:1 대화창을 연 경우 (onStartDirect)
//       ② 주소록에서 해당 프로필을 클릭한 경우 (프로필 카드 열기)
//   - 내 계정 기준 localStorage 에 보관 (hiddenContacts.js 와 동일 패턴)
// ─────────────────────────────────────────────────────────────
import useStore from '../store/useStore'

export const SEEN_CONTACTS_EVENT = 'at:seenContacts:changed'

const keyFor = (uid) => `at:seenContacts:${uid || 'anon'}`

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

/** 현재 로그인 사용자가 "확인함" 처리한 연락처 ID Set */
export function getSeenContactIds() {
  return readSet(currentUid())
}

/** 특정 ID가 확인됨 상태인지 */
export function isContactSeen(id) {
  return getSeenContactIds().has(String(id))
}

/** 연락처를 확인함으로 기록 — 변경 이벤트 발행 (N 뱃지 제거) */
export function markContactSeen(id) {
  if (id == null) return
  const uid = currentUid()
  const set = readSet(uid)
  const sid = String(id)
  if (set.has(sid)) return
  set.add(sid)
  writeSet(uid, set)
  window.dispatchEvent(new CustomEvent(SEEN_CONTACTS_EVENT, { detail: { id: sid } }))
}
