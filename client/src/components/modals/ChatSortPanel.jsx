// 경로: client/src/components/modals/ChatSortPanel.jsx
// 기능: 채팅방 순서 정렬 — 우측(메인영역 좌상단) 패널.
//   [NEW 2026-07-12]
//   · ChatPage 의 activePanel 방식으로 열린다 (친구 추가/ErpInviteModal 과 동일 위치·톤).
//   · 정렬 기준: 최신 순 / 안 읽은 순 / 즐겨찾기 순 / 이름 순  (localStorage: at_chat_sort_v2)
//   · 아이콘은 lucide 의존 없이 인라인 SVG 사용 —
//     (ArrowDownUp 은 설치된 lucide 버전에 없어 "ReferenceError: ArrowDownUp is not defined" 발생했음)

import { useState } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import { useBreakpoint } from '../../hooks/useBreakpoint'

const SORTS = [
  { key: 'recent',   label: '최신 순',     desc: '마지막 메시지가 최근인 순서' },
  { key: 'unread',   label: '안 읽은 순',   desc: '안 읽은 방을 위로' },
  { key: 'favorite', label: '즐겨찾기 순', desc: '즐겨찾기한 방을 위로' },
  { key: 'name',     label: '이름 순',     desc: '가나다 순' },
]

// 정렬 아이콘 (인라인 SVG — 외부 아이콘 의존 제거)
function SortGlyph({ size = 16, color = '#1e40af' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 3v18" />
      <path d="M3 7l4-4 4 4" />
      <path d="M17 21V3" />
      <path d="M13 17l4 4 4-4" />
    </svg>
  )
}

export default function ChatSortPanel({ value, onChange, onClose }) {
  const { isMobile } = useBreakpoint()
  // [FIX 2026-07-12] 선택이 화면에 반영 안 되던 문제 —
  //   기존엔 value 를 부모(ChatPage)가 localStorage 에서 '한 번' 계산해 넘겨서
  //   클릭해도 prop 이 안 바뀌어 리렌더/라디오 갱신이 없었다. → 패널이 상태를 직접 보유.
  const [cur, setCur] = useState(value || 'recent')

  const pick = (k) => {
    setCur(k)          // 라디오 즉시 반영
    onChange(k)        // localStorage 저장 + 목록 재정렬 이벤트
  }

  return (
    <div style={{
      flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden',
      background: 'var(--bg-surface, #fff)',
    }}>
      {/* ── 헤더 (친구 추가 패널과 동일 구성) ── */}
      <div style={{
        padding: isMobile ? '10px 12px' : '14px 16px 12px',
        borderBottom: '1px solid var(--border-s)',
        display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0,
      }}>
        {isMobile ? (
          <button onClick={onClose} aria-label="뒤로가기"
            style={{
              width: 36, height: 36, border: 'none', borderRadius: 8,
              background: 'transparent', cursor: 'pointer', flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center', marginLeft: -4,
            }}>
            <ArrowLeft size={20} color="var(--text-1)" />
          </button>
        ) : (
          <div style={{
            width: 32, height: 32, borderRadius: 8, background: '#e8f0fc',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}>
            <SortGlyph size={16} color="#1e40af" />
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 600, color: 'var(--text-1)' }}>
            채팅방 순서 정렬
          </div>
        </div>
        {!isMobile && (
          <button onClick={onClose} aria-label="닫기"
            style={{
              width: 26, height: 26, border: 'none', borderRadius: 7,
              background: 'transparent', cursor: 'pointer', flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--hover-bg,#f0f0f0)'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            <X size={14} color="var(--text-3)" />
          </button>
        )}
      </div>

      {/* ── 정렬 목록 (라디오) ── */}
      <div style={{ padding: '6px 0 10px', overflowY: 'auto' }}>
        {SORTS.map(o => {
          const on = cur === o.key
          return (
            <button key={o.key}
              // [FIX 2026-07-12] 선택해도 자동으로 닫지 않는다.
              //   (닫기는 X 버튼 / 패널 바깥(오버레이) 클릭 / ESC 로만)
              onClick={() => pick(o.key)}
              style={{
                display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between',
                gap: 10, padding: '12px 16px', textAlign: 'left',
                background: on ? 'rgba(30,64,175,0.05)' : 'none',
                border: 'none', cursor: 'pointer',
              }}
              onMouseEnter={e => { if (!on) e.currentTarget.style.background = 'var(--hover-bg,#f6f7f9)' }}
              onMouseLeave={e => { if (!on) e.currentTarget.style.background = 'none' }}>
              <span style={{ minWidth: 0 }}>
                <span style={{
                  display: 'block', fontSize: 13.5,
                  fontWeight: on ? 600 : 500,
                  color: on ? '#1e40af' : 'var(--text-1)',
                }}>{o.label}</span>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>
                  {o.desc}
                </span>
              </span>
              <span style={{
                width: 18, height: 18, borderRadius: '50%', flexShrink: 0, boxSizing: 'border-box',
                border: on ? '5.5px solid #1e40af' : '1.5px solid var(--border-s, #cbd5e1)',
                background: '#fff',
              }} />
            </button>
          )
        })}
      </div>
    </div>
  )
}
