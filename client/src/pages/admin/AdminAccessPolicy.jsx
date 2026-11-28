// 경로: client/src/pages/admin/AdminAccessPolicy.jsx
import { useState, useEffect } from 'react'
import { Save, RefreshCw, Info } from 'lucide-react'
import { adminAPI } from '../../api/adminApi'

// [v3 2026-04-28] 회원 유형 체계 단순화
//   member_type 은 DB 트리거(sync_tenant_member_type)에서 파생됩니다.
//     tenant_type 1 → member_type 1 (ERP회원사)
//     tenant_type 2 → member_type 2 (파트너 회원사)
//     tenant_type 9 → member_type 9 (1회성 게스트)
//   v2 의 일반회원(tenant_type=2,3 → member_type=2) 체계는 폐지.
//   v3 의 member_type=2 는 "파트너" 의미.
const TYPES = [
  { value: 1, label: 'ERP회원',  color: '#3b82f6' },
  { value: 2, label: '파트너',   color: '#7c3aed' },
  { value: 9, label: '1회성',    color: '#f59e0b' },
]

const POLICIES = ['allow_direct','allow_group','allow_note','allow_record']
const POLICY_LABELS = { allow_direct:'1:1채팅', allow_group:'그룹초대', allow_note:'쪽지', allow_record:'녹취' }

function initPolicyMap() {
  const map = {}
  TYPES.forEach(f => TYPES.forEach(t => {
    const key = `${f.value}:${t.value}`
    map[key] = { from_type: f.value, to_type: t.value, allow_direct: true, allow_group: true, allow_note: true, allow_record: false }
  }))
  return map
}

export default function AdminAccessPolicy() {
  const [policyMap, setPolicyMap] = useState(initPolicyMap)
  const [loading,   setLoading]   = useState(true)
  const [saving,    setSaving]    = useState(false)
  const [saved,     setSaved]     = useState(false)
  const [error,     setError]     = useState('')

  useEffect(() => { loadPolicies() }, [])

  async function loadPolicies() {
    setLoading(true)
    try {
      const rows = await adminAPI.accessPolicies()
      const next = { ...initPolicyMap() }
      rows.forEach(r => {
        const key = `${r.from_type}:${r.to_type}`
        if (next[key]) next[key] = { ...next[key], ...r }
      })
      setPolicyMap(next)
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  function toggle(fromType, toType, policyKey) {
    const key = `${fromType}:${toType}`
    setPolicyMap(prev => ({
      ...prev,
      [key]: { ...prev[key], [policyKey]: !prev[key][policyKey] }
    }))
    setSaved(false)
  }

  async function save() {
    setSaving(true); setError('')
    try {
      const policies = Object.values(policyMap)
      await adminAPI.saveAccessPolicies(policies)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (e) { setError(e.message) }
    finally { setSaving(false) }
  }

  const CellToggle = ({ fromType, toType, policyKey }) => {
    const key = `${fromType}:${toType}`
    const val = policyMap[key]?.[policyKey]
    return (
      <button onClick={() => toggle(fromType, toType, policyKey)}
        style={{
          width: 28, height: 22, borderRadius: 5, border: 'none', cursor: 'pointer',
          fontSize: 11, fontWeight: 700, fontFamily: 'inherit',
          background: val ? 'rgba(34,197,94,0.14)' : 'rgba(239,68,68,0.12)',
          color:      val ? '#22c55e'               : '#ef4444',
          transition: 'all .12s',
        }}>
        {val ? 'O' : 'X'}
      </button>
    )
  }

  return (
    <div style={{ padding: '20px 24px', maxWidth: 900 }}>
      {/* 헤더 */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:20 }}>
        <div>
          <h2 style={{ fontSize:16, fontWeight:700, color:'var(--ad-text)', margin:0 }}>접근 정책 관리</h2>
          <p style={{ fontSize:12, color:'var(--ad-sub)', marginTop:4 }}>
            회원 그룹 간 채팅·그룹초대·쪽지 허용 여부를 설정합니다. O=허용 / X=차단
          </p>
        </div>
        <div style={{ display:'flex', gap:8 }}>
          <button onClick={loadPolicies} disabled={loading}
            style={{ display:'flex', alignItems:'center', gap:5, padding:'7px 14px', borderRadius:8,
              border:'1px solid rgba(15,23,42,0.10)', background:'rgba(15,23,42,0.05)',
              color:'var(--ad-muted)', fontSize:12, cursor:'pointer', fontFamily:'inherit' }}>
            <RefreshCw size={13} style={{ animation: loading ? 'spin 1s linear infinite' : 'none' }}/> 새로고침
          </button>
          <button onClick={save} disabled={saving}
            style={{ display:'flex', alignItems:'center', gap:5, padding:'7px 16px', borderRadius:8,
              border: saved ? '1px solid rgba(34,197,94,0.3)' : '1px solid rgba(245,158,11,0.3)',
              background: saved ? 'rgba(34,197,94,0.12)' : 'rgba(245,158,11,0.12)',
              color: saved ? '#22c55e' : '#f59e0b',
              fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
            <Save size={13}/> {saving ? '저장 중...' : saved ? '저장됨 ✓' : '변경사항 저장'}
          </button>
        </div>
      </div>

      {error && (
        <div style={{ padding:'8px 12px', marginBottom:12, borderRadius:7,
          background:'rgba(239,68,68,0.1)', border:'1px solid rgba(239,68,68,0.2)',
          color:'#ef4444', fontSize:12 }}>
          {error}
        </div>
      )}

      {/* 안내 */}
      <div style={{ display:'flex', alignItems:'flex-start', gap:8, padding:'10px 14px', marginBottom:16,
        background:'rgba(59,130,246,0.07)', border:'1px solid rgba(59,130,246,0.15)',
        borderRadius:8 }}>
        <Info size={13} style={{ color:'#3b82f6', flexShrink:0, marginTop:1 }}/>
        <div style={{ fontSize:11.5, color:'var(--ad-muted)', lineHeight:1.7 }}>
          <strong style={{ color:'#94a3b8' }}>행 = 발신 그룹 / 열 = 수신 그룹.</strong>
          동일 그룹 내 허용 여부도 설정할 수 있습니다.
          변경 후 반드시 <strong style={{ color:'#f59e0b' }}>저장</strong>을 눌러야 서버에 즉시 반영됩니다.
        </div>
      </div>

      {/* 정책 카드 3개 */}
      {loading ? (
        <div style={{ textAlign:'center', padding:'40px 0', color:'var(--ad-sub)', fontSize:13 }}>로딩 중...</div>
      ) : (
        POLICIES.map(pKey => (
          <div key={pKey} style={{
            background:'var(--ad-card)', border:'1px solid rgba(15,23,42,0.10)',
            borderRadius:10, padding:'16px 18px', marginBottom:14,
          }}>
            <h3 style={{ fontSize:13, fontWeight:700, color:'var(--ad-text2)', marginBottom:14 }}>
              {POLICY_LABELS[pKey]}
              {pKey === 'allow_direct' && <span style={{ fontSize:10, color:'var(--ad-sub)', fontWeight:400, marginLeft:6 }}>1:1 채팅방 개설 허용 여부</span>}
              {pKey === 'allow_group'  && <span style={{ fontSize:10, color:'var(--ad-sub)', fontWeight:400, marginLeft:6 }}>그룹 채팅방 초대 허용 여부</span>}
              {pKey === 'allow_note'   && <span style={{ fontSize:10, color:'var(--ad-sub)', fontWeight:400, marginLeft:6 }}>쪽지(1:N 메시지) 발송 허용 여부</span>}
              {pKey === 'allow_record' && (
                <span style={{ fontSize:10, color:'#7c3aed', fontWeight:400, marginLeft:6 }}>
                  영상통화 녹취 허용 여부 — 발신자(녹취하는 사람) 그룹 기준, 1:1·그룹방 공통 적용
                  <span style={{ marginLeft:6, background:'rgba(124,58,237,0.2)', color:'#c4b5fd', fontSize:9, padding:'1px 5px', borderRadius:3, fontWeight:700 }}>NEW</span>
                </span>
              )}
            </h3>

            {/* 테이블 */}
            <div style={{ overflowX:'auto' }}>
              <table style={{ borderCollapse:'collapse', width:'100%', fontSize:12 }}>
                <thead>
                  <tr>
                    <th style={{ padding:'6px 10px', textAlign:'left', color:'var(--ad-sub)', fontWeight:600, fontSize:11, borderBottom:'1px solid rgba(15,23,42,0.08)', width:100 }}>
                      발신 ↓ / 수신 →
                    </th>
                    {TYPES.map(t => (
                      <th key={t.value} style={{ padding:'6px 16px', textAlign:'center',
                        color: t.color, fontWeight:600, fontSize:11,
                        borderBottom:'1px solid rgba(15,23,42,0.08)' }}>
                        {t.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {TYPES.map(from => (
                    <tr key={from.value} style={{ borderBottom:'1px solid rgba(15,23,42,0.05)' }}>
                      <td style={{ padding:'8px 10px', color: from.color, fontWeight:600, fontSize:12 }}>
                        {from.label}
                      </td>
                      {TYPES.map(to => (
                        <td key={to.value} style={{ padding:'8px 16px', textAlign:'center' }}>
                          <CellToggle fromType={from.value} toType={to.value} policyKey={pKey}/>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}

      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
    </div>
  )
}