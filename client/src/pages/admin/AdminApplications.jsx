// 경로: client/src/pages/admin/AdminApplications.jsx
// 기능: 가입 신청 관리 화면 (3탭 구조)
//
// [v3 2026-04-28] 자가가입 폐지로 패널 1, 3 은 신규 데이터 유입 X
//   파트너/1회성은 ERP 직원의 초대(/api/external-invite)로만 가입 가능
//   기존 데이터 처리 및 조회용으로만 유지
//
//  ┌─ 일반회원사 (구)      ─┐  v3 에선 신규 데이터 X — 기존 데이터 정리용
//  ├─ 일반회원사(추가인원) ─┤  ✅ 유효: ERP사 내부 추가 인원 신청 (org_member_requests)
//  └─ 일반회원 (구)        ─┘  v3 에선 신규 데이터 X — 기존 데이터 정리용
//
//  승인: PUT /api/admin/users/:id/approve → is_approved=TRUE, is_active=TRUE 동시 처리
//  반려: approve=false → is_approved/is_active 그대로 유지
//
// 수정: 2026-04-28 (v3) — 자가가입 폐지 명시
// 수정: 2026-03-19 — 탭 구조 재편

import { useState, useEffect, useCallback } from 'react'
import { adminAPI } from '../../api/adminApi'
import {
  ClipboardList, Check, X, Mail, Building2,
  Clock, CheckCircle, RefreshCw,
  Shield, User, UserPlus,
} from 'lucide-react'
import { appConfirm } from '../../components/ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업

/* ── 날짜 포맷 ─────────────────────────────────────────── */
function fmtDate(iso) {
  if (!iso) return '-'
  return new Date(iso).toLocaleString('ko-KR', {
    year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hour12:false,
  })
}

/* ── 공용: 안내 배너 ────────────────────────────────────── */
function InfoBanner({ icon: Icon, color, bg, border, children }) {
  return (
    <div style={{
      display:'flex', alignItems:'flex-start', gap:8, padding:'8px 12px',
      borderRadius:8, background:bg, border:`1px solid ${border}`, marginBottom:14,
    }}>
      <Icon size={12} style={{ color, flexShrink:0, marginTop:1 }} />
      <p style={{ fontSize:11, lineHeight:1.6, color, margin:0 }}>{children}</p>
    </div>
  )
}

/* ── 공용: 통계 카드 ────────────────────────────────────── */
function StatCards({ items }) {
  return (
    <div style={{
      display:'grid',
      gridTemplateColumns:`repeat(${items.length},1fr)`,
      gap:10, marginBottom:16,
    }}>
      {items.map(s => (
        <div key={s.label} style={{
          borderRadius:10, padding:'12px 14px',
          background: s.bg || 'rgba(15,23,42,0.04)',
          border:'1px solid rgba(15,23,42,0.08)',
        }}>
          <div style={{ fontSize:10, color:'var(--ad-sub)', marginBottom:4 }}>{s.label}</div>
          <div style={{ fontSize:22, fontWeight:700, color: s.value > 0 ? s.color : '#d1d5db' }}>
            {s.value}
          </div>
        </div>
      ))}
    </div>
  )
}

/* ── 공용: 빈 상태 ──────────────────────────────────────── */
function EmptyMsg({ icon, msg }) {
  return (
    <div style={{ textAlign:'center', padding:'36px 0' }}>
      {icon && <div style={{ marginBottom:10, display:'flex', justifyContent:'center' }}>{icon}</div>}
      <div style={{ fontSize:13, color:'var(--ad-sub)' }}>{msg}</div>
    </div>
  )
}

/* ── 공용: 패널 헤더 래퍼 ──────────────────────────────── */
function PanelShell({ icon: Icon, iconColor, iconBg, title, desc, loading, onRefresh, children }) {
  return (
    <div>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:16 }}>
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          <div style={{
            width:32, height:32, borderRadius:8,
            background:iconBg, border:`1px solid ${iconColor}55`,
            display:'flex', alignItems:'center', justifyContent:'center',
          }}>
            <Icon size={15} style={{ color:iconColor }} />
          </div>
          <div>
            <div style={{ fontSize:14, fontWeight:700, color:'var(--ad-text)' }}>{title}</div>
            <div style={{ fontSize:11, color:'var(--ad-sub)' }}>{desc}</div>
          </div>
        </div>
        <button onClick={onRefresh} disabled={loading}
          style={{
            height:30, padding:'0 10px', borderRadius:7,
            border:'1px solid rgba(15,23,42,0.10)', background:'transparent',
            color:'#5a6a8a', fontSize:11, fontWeight:600, cursor:'pointer',
            display:'flex', alignItems:'center', gap:4,
          }}>
          <RefreshCw size={11} style={{ animation: loading ? 'spin 1s linear infinite' : '' }} />
          새로고침
        </button>
      </div>
      {children}
    </div>
  )
}

/* ── 공용: 사용자 카드 행 ───────────────────────────────── */
function UserRow({ user, busyId, onApprove, onReject, badgeLabel, badgeColor, badgeBg }) {
  const isBusy = busyId === user.id
  return (
    <div style={{
      display:'flex', alignItems:'center', gap:12, padding:'12px 16px',
      borderRadius:10, marginBottom:6,
      background:'rgba(15,23,42,0.04)', border:'1px solid rgba(15,23,42,0.10)',
    }}>
      {/* 아바타 */}
      <div style={{
        width:36, height:36, borderRadius:10, flexShrink:0,
        background: badgeBg,
        display:'flex', alignItems:'center', justifyContent:'center',
        fontSize:14, fontWeight:700, color: badgeColor,
      }}>
        {(user.username || '?')[0].toUpperCase()}
      </div>

      {/* 정보 */}
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:3 }}>
          <span style={{ fontSize:13, fontWeight:700, color:'var(--ad-text)' }}>{user.username}</span>
          <span style={{
            fontSize:9, fontWeight:700, padding:'2px 7px', borderRadius:6,
            background: badgeBg, color: badgeColor,
          }}>{badgeLabel}</span>
        </div>
        <div style={{ fontSize:11, color:'#5a6a8a', display:'flex', gap:10, flexWrap:'wrap' }}>
          <span style={{ display:'flex', alignItems:'center', gap:3 }}>
            <Mail size={10}/>{user.email}
          </span>
          <span style={{ display:'flex', alignItems:'center', gap:3 }}>
            <Building2 size={10}/>{user.tenant_name}
          </span>
          <span style={{ fontSize:10, color:'var(--ad-sub)' }}>{fmtDate(user.created_at)}</span>
        </div>
      </div>

      {/* 버튼 */}
      <div style={{ display:'flex', gap:6, flexShrink:0 }}>
        <button
          onClick={() => onApprove(user.id, user.username)}
          disabled={isBusy}
          style={{
            display:'flex', alignItems:'center', gap:4,
            height:30, padding:'0 12px', borderRadius:7, border:'none', cursor:'pointer',
            background: isBusy ? 'rgba(15,23,42,0.06)' : 'rgba(16,185,129,0.15)',
            color: isBusy ? 'var(--ad-sub)' : '#059669',
            fontSize:11, fontWeight:700, opacity: isBusy ? 0.6 : 1,
          }}>
          <Check size={11}/>
          {isBusy ? '처리 중...' : '승인'}
        </button>
        <button
          onClick={() => onReject(user.id, user.username)}
          disabled={isBusy}
          style={{
            display:'flex', alignItems:'center', gap:4,
            height:30, padding:'0 12px', borderRadius:7, border:'none', cursor:'pointer',
            background:'rgba(239,68,68,0.10)', color:'#dc2626',
            fontSize:11, fontWeight:700, opacity: isBusy ? 0.6 : 1,
          }}>
          <X size={11}/>반려
        </button>
      </div>
    </div>
  )
}

/* ════════════════════════════════════════════════════════
   패널 1: 일반회원사  (tenant_type=2)
   ════════════════════════════════════════════════════════ */
function NormalTenantPanel({ onBadgeChange }) {
  const [data,    setData]    = useState([])
  const [loading, setLoading] = useState(false)
  const [busyId,  setBusyId]  = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res  = await adminAPI.normalMembers()
      const list = res.users || []
      setData(list)
      onBadgeChange?.('normal', list.length)
    } catch (e) { console.error('[normalMembers]', e) }
    finally { setLoading(false) }
  }, [onBadgeChange])

  useEffect(() => { load() }, [load])

  const approve = async (id, name) => {
    if (!await appConfirm(`"${name}"님의 가입을 승인하시겠습니까?\n승인 후 로그인이 가능하며 안내 이메일이 발송됩니다.`)) return
    setBusyId(id)
    try { await adminAPI.approve(id, true);  await load() }
    catch (e) { alert(e.message) }
    finally { setBusyId(null) }
  }

  const reject = async (id, name) => {
    if (!await appConfirm(`"${name}"님의 가입 신청을 반려하시겠습니까?\n계정이 비활성 상태로 유지됩니다.`)) return
    setBusyId(id)
    try { await adminAPI.approve(id, false); await load() }
    catch (e) { alert(e.message) }
    finally { setBusyId(null) }
  }

  return (
    <PanelShell
      icon={Building2} iconColor="#7c3aed" iconBg="rgba(124,58,237,0.15)"
      title="일반회원사 가입 승인"
      desc="신규 테넌트를 생성하며 가입한 일반회원사 계정 승인·반려"
      loading={loading} onRefresh={load}
    >
      <StatCards items={[
        { label:'승인 대기', value:data.length, color:'#d97706', bg:'rgba(251,191,36,0.08)' },
        { label:'전체 신청', value:data.length, color:'#5a6a8a' },
      ]} />
      <InfoBanner icon={Shield} color="#7c3aed" bg="rgba(124,58,237,0.07)" border="rgba(124,58,237,0.25)">
        승인 시 해당 계정으로 <strong>로그인이 가능</strong>해지며, 승인 안내 이메일이 발송됩니다.
      </InfoBanner>
      {loading
        ? <EmptyMsg msg="불러오는 중..." />
        : data.length === 0
          ? <EmptyMsg icon={<CheckCircle size={32} style={{ color:'#059669' }} />} msg="승인 대기 중인 신청이 없습니다" />
          : data.map(u => (
            <UserRow key={u.id} user={u} busyId={busyId}
              onApprove={approve} onReject={reject}
              badgeLabel="일반회원사" badgeColor="#7c3aed" badgeBg="rgba(124,58,237,0.18)" />
          ))
      }
    </PanelShell>
  )
}

/* ════════════════════════════════════════════════════════
   패널 2: 일반회원사 추가 인원 (org_member_requests)
   ════════════════════════════════════════════════════════ */
function OrgAddPanel({ onBadgeChange }) {
  const [data,    setData]    = useState([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const list    = await adminAPI.orgRequests()
      const arr     = Array.isArray(list) ? list : []
      setData(arr)
      onBadgeChange?.('org', arr.filter(r => r.status === 'pending').length)
    } catch (e) { console.error('[orgRequests]', e) }
    finally { setLoading(false) }
  }, [onBadgeChange])

  useEffect(() => { load() }, [load])

  const approve = async (id, name) => {
    if (!await appConfirm(`${name}님의 추가 신청을 승인하시겠습니까?\n계정이 생성되고 승인 이메일이 발송됩니다.`)) return
    try { await adminAPI.approveOrgReq(id); await load() }
    catch (e) { alert(e.message) }
  }

  const pending  = data.filter(r => r.status === 'pending')
  const approved = data.filter(r => r.status === 'approved')

  return (
    <PanelShell
      icon={UserPlus} iconColor="#2563eb" iconBg="rgba(96,165,250,0.15)"
      title="일반회원사 추가 인원 승인"
      desc="기존 일반회원사 조직원의 추가 인원 신청 처리"
      loading={loading} onRefresh={load}
    >
      <StatCards items={[
        { label:'대기 중',   value:pending.length,  color:'#d97706', bg:'rgba(251,191,36,0.08)' },
        { label:'승인 완료', value:approved.length, color:'#059669', bg:'rgba(16,185,129,0.08)' },
      ]} />
      <InfoBanner icon={Shield} color="#2563eb" bg="rgba(96,165,250,0.07)" border="rgba(96,165,250,0.25)">
        승인 시 해당 조직의 구성원으로 계정이 생성되며 안내 이메일이 발송됩니다.
      </InfoBanner>

      {loading ? (
        <EmptyMsg msg="불러오는 중..." />
      ) : data.length === 0 ? (
        <EmptyMsg icon={<CheckCircle size={32} style={{ color:'#059669' }} />} msg="추가 신청 내역이 없습니다" />
      ) : (
        <div style={{
          background:'rgba(15,23,42,0.03)',
          border:'1px solid rgba(15,23,42,0.08)', borderRadius:12, overflow:'hidden',
        }}>
          <table style={{ width:'100%', borderCollapse:'collapse' }}>
            <thead>
              <tr style={{ background:'rgba(15,23,42,0.04)', borderBottom:'1px solid rgba(15,23,42,0.08)' }}>
                {['신청자 (조직)', '추가 대상', '이메일', '상태', '신청일', '처리'].map(h => (
                  <th key={h} style={{
                    padding:'10px 14px', textAlign:'left',
                    fontSize:10, fontWeight:600, color:'var(--ad-sub)',
                    textTransform:'uppercase', letterSpacing:'0.05em',
                  }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map(r => (
                <tr key={r.id} style={{ borderBottom:'1px solid rgba(15,23,42,0.05)' }}
                  onMouseEnter={e => e.currentTarget.style.background='rgba(15,23,42,0.03)'}
                  onMouseLeave={e => e.currentTarget.style.background='transparent'}>
                  <td style={{ padding:'11px 14px', verticalAlign:'middle' }}>
                    <div style={{ fontSize:12, fontWeight:600, color:'var(--ad-text)' }}>{r.requester_name}</div>
                    <div style={{ fontSize:10, color:'var(--ad-sub)' }}>{r.tenant_name}</div>
                  </td>
                  <td style={{ padding:'11px 14px', verticalAlign:'middle', fontSize:13, color:'var(--ad-text2)', fontWeight:500 }}>{r.username}</td>
                  <td style={{ padding:'11px 14px', verticalAlign:'middle', fontSize:12, color:'var(--ad-sub)', fontFamily:'monospace' }}>{r.email}</td>
                  <td style={{ padding:'11px 14px', verticalAlign:'middle' }}>
                    <span style={{
                      display:'inline-flex', alignItems:'center', gap:3,
                      fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:20,
                      background: r.status==='pending' ? 'rgba(251,191,36,0.12)' : 'rgba(16,185,129,0.12)',
                      color:       r.status==='pending' ? '#d97706'               : '#059669',
                    }}>
                      {r.status==='pending' ? <Clock size={10}/> : <CheckCircle size={10}/>}
                      {r.status==='pending' ? '대기' : '승인 완료'}
                    </span>
                  </td>
                  <td style={{ padding:'11px 14px', verticalAlign:'middle', fontSize:11, color:'var(--ad-sub)' }}>
                    {fmtDate(r.created_at)}
                  </td>
                  <td style={{ padding:'11px 14px', verticalAlign:'middle' }}>
                    {r.status === 'pending' && (
                      <button onClick={() => approve(r.id, r.username)}
                        style={{
                          height:28, padding:'0 12px', borderRadius:6,
                          border:'1px solid #059669', background:'rgba(16,185,129,0.10)',
                          color:'#059669', fontSize:11, fontWeight:700, cursor:'pointer',
                          display:'flex', alignItems:'center', gap:4,
                        }}>
                        <Check size={11}/>승인
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PanelShell>
  )
}

/* ════════════════════════════════════════════════════════
   패널 3: 일반회원  (tenant_type=3, GENERAL 테넌트)
   ════════════════════════════════════════════════════════ */
function GeneralMemberPanel({ onBadgeChange }) {
  const [data,    setData]    = useState([])
  const [loading, setLoading] = useState(false)
  const [busyId,  setBusyId]  = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res  = await adminAPI.generalMembers()
      const list = res.users || []
      setData(list)
      onBadgeChange?.('general', list.length)
    } catch (e) { console.error('[generalMembers]', e) }
    finally { setLoading(false) }
  }, [onBadgeChange])

  useEffect(() => { load() }, [load])

  const approve = async (id, name) => {
    if (!await appConfirm(`"${name}"님의 일반회원 가입을 승인하시겠습니까?\n승인 후 로그인이 가능하며 안내 이메일이 발송됩니다.`)) return
    setBusyId(id)
    try { await adminAPI.approve(id, true);  await load() }
    catch (e) { alert(e.message) }
    finally { setBusyId(null) }
  }

  const reject = async (id, name) => {
    if (!await appConfirm(`"${name}"님의 가입 신청을 반려하시겠습니까?`)) return
    setBusyId(id)
    try { await adminAPI.approve(id, false); await load() }
    catch (e) { alert(e.message) }
    finally { setBusyId(null) }
  }

  return (
    <PanelShell
      icon={User} iconColor="#059669" iconBg="rgba(52,211,153,0.15)"
      title="일반회원 가입 승인"
      desc="GENERAL 테넌트에 가입한 일반회원 계정 승인·반려"
      loading={loading} onRefresh={load}
    >
      <StatCards items={[
        { label:'승인 대기', value:data.length, color:'#d97706', bg:'rgba(251,191,36,0.08)' },
        { label:'전체 신청', value:data.length, color:'#5a6a8a' },
      ]} />
      <InfoBanner icon={Shield} color="#059669" bg="rgba(52,211,153,0.07)" border="rgba(52,211,153,0.25)">
        일반회원 승인 시 <strong>로그인이 가능</strong>해지며, 회원사 직원의 초대를 통해 채팅에 참여할 수 있습니다.
      </InfoBanner>
      {loading
        ? <EmptyMsg msg="불러오는 중..." />
        : data.length === 0
          ? <EmptyMsg icon={<CheckCircle size={32} style={{ color:'#059669' }} />} msg="승인 대기 중인 신청이 없습니다" />
          : data.map(u => (
            <UserRow key={u.id} user={u} busyId={busyId}
              onApprove={approve} onReject={reject}
              badgeLabel="일반회원" badgeColor="#059669" badgeBg="rgba(52,211,153,0.18)" />
          ))
      }
    </PanelShell>
  )
}

/* ════════════════════════════════════════════════════════
   메인 컴포넌트
   ════════════════════════════════════════════════════════ */
export default function AdminApplications() {
  const [activeTab, setActiveTab] = useState('normal')
  const [badges,    setBadges]    = useState({ normal:0, org:0, general:0 })

  const updateBadge = useCallback((key, count) => {
    setBadges(prev => ({ ...prev, [key]: count }))
  }, [])

  const TABS = [
    { key:'normal',  label:'일반회원사',           icon:Building2, color:'#7c3aed' },
    { key:'org',     label:'일반회원사(추가인원)',  icon:UserPlus,  color:'#2563eb' },
    { key:'general', label:'일반회원',              icon:User,      color:'#059669' },
  ]

  return (
    <div style={{ fontFamily:"'Noto Sans KR', system-ui, sans-serif" }}>

      {/* 페이지 헤더 */}
      <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:24 }}>
        <div style={{
          width:36, height:36, borderRadius:10,
          background:'rgba(124,58,237,0.15)', border:'1px solid rgba(124,58,237,0.25)',
          display:'flex', alignItems:'center', justifyContent:'center',
        }}>
          <ClipboardList size={17} style={{ color:'#7c3aed' }} />
        </div>
        <div>
          <h2 style={{ fontSize:16, fontWeight:700, color:'var(--ad-text)', margin:0 }}>가입 신청 관리</h2>
          <p style={{ fontSize:11, color:'var(--ad-sub)', margin:0 }}>회원 유형별 가입 신청 승인·반려 처리</p>
        </div>
      </div>

      {/* 탭 네비게이션 */}
      <div style={{
        display:'flex', gap:0, marginBottom:24,
        borderBottom:'2px solid rgba(15,23,42,0.08)',
      }}>
        {TABS.map(t => {
          const isActive = activeTab === t.key
          const badge    = badges[t.key]
          return (
            <button key={t.key} onClick={() => setActiveTab(t.key)}
              style={{
                display:'flex', alignItems:'center', gap:7,
                padding:'10px 20px', border:'none', background:'transparent', cursor:'pointer',
                fontSize:13, fontWeight:600, whiteSpace:'nowrap',
                color: isActive ? t.color : 'var(--ad-sub)',
                borderBottom: isActive ? `2px solid ${t.color}` : '2px solid transparent',
                marginBottom:-2, transition:'color .15s',
              }}>
              <t.icon size={13} />
              {t.label}
              {badge > 0 && (
                <span style={{
                  fontSize:10, fontWeight:700, padding:'1px 7px', borderRadius:10, lineHeight:'16px',
                  background: isActive ? t.color : 'rgba(15,23,42,0.14)',
                  color: isActive ? '#fff' : '#c8d0e0',
                }}>{badge}</span>
              )}
            </button>
          )
        })}
      </div>

      {/* 탭 패널 */}
      {activeTab === 'normal'  && <NormalTenantPanel  onBadgeChange={updateBadge} />}
      {activeTab === 'org'     && <OrgAddPanel         onBadgeChange={updateBadge} />}
      {activeTab === 'general' && <GeneralMemberPanel  onBadgeChange={updateBadge} />}

      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  )
}