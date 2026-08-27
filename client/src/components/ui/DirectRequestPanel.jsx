// 경로: client/src/components/ui/DirectRequestPanel.jsx
// [FEATURE] 외부 테넌트 대화 요청 수신 팝업 — 수락/거절/차단

import { UserPlus, Check, X, ShieldOff } from 'lucide-react'

export default function DirectRequestPanel({ requests, onRespond }) {
  if (!requests || requests.length === 0) return null

  return (
    <div style={{
      position: 'fixed', top: 16, right: 16, zIndex: 9998,
      display: 'flex', flexDirection: 'column', gap: 8,
      pointerEvents: 'none',
    }}>
      {requests.map(req => (
        <div key={req.requesterId} style={{
          pointerEvents: 'auto',
          width: 320,
          background: 'var(--bg2, #131f35)',
          border: '0.5px solid rgba(255,255,255,0.12)',
          borderRadius: 16,
          padding: '14px 16px',
          boxShadow: '0 8px 32px rgba(0,0,0,0.45)',
          animation: 'slide-in-right 0.2s ease',
        }}>
          {/* 헤더 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <div style={{
              width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
              background: 'rgba(36,85,164,0.25)', color: '#6dd5c2',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <UserPlus size={16} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#e2e8f4', marginBottom: 1 }}>
                대화 요청
              </div>
              <div style={{ fontSize: 11, color: '#7a8aaa', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <span style={{ color: '#c4d4e8', fontWeight: 500 }}>{req.requesterName}</span>
                {req.requesterTenant && (
                  <span style={{ marginLeft: 4 }}>({req.requesterTenant})</span>
                )}
              </div>
            </div>
          </div>

          {/* 안내 문구 */}
          <p style={{ fontSize: 11, color: '#5a6a8a', marginBottom: 12, lineHeight: 1.5 }}>
            외부 조직으로부터 대화 요청이 왔습니다. 수락하시겠습니까?
          </p>

          {/* 버튼 3개 */}
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              onClick={() => onRespond(req.requesterId, 'accept')}
              style={{
                flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
                gap: 4, height: 32, borderRadius: 8, border: 'none', cursor: 'pointer',
                background: 'rgba(109,213,194,0.18)', color: '#6dd5c2',
                fontSize: 12, fontWeight: 600,
              }}>
              <Check size={12} /> 수락
            </button>
            <button
              onClick={() => onRespond(req.requesterId, 'reject')}
              style={{
                flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
                gap: 4, height: 32, borderRadius: 8, cursor: 'pointer',
                background: 'rgba(255,255,255,0.05)',
                border: '0.5px solid rgba(255,255,255,0.10)',
                color: '#7a8aaa', fontSize: 12, fontWeight: 600,
              }}>
              <X size={12} /> 거절
            </button>
            <button
              onClick={() => onRespond(req.requesterId, 'block')}
              style={{
                flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
                gap: 4, height: 32, borderRadius: 8, cursor: 'pointer',
                background: 'rgba(220,38,38,0.10)',
                border: '0.5px solid rgba(220,38,38,0.20)',
                color: '#f87171', fontSize: 12, fontWeight: 600,
              }}>
              <ShieldOff size={12} /> 차단
            </button>
          </div>
        </div>
      ))}

      <style>{`
        @keyframes slide-in-right {
          from { opacity: 0; transform: translateX(20px); }
          to   { opacity: 1; transform: translateX(0); }
        }
      `}</style>
    </div>
  )
}