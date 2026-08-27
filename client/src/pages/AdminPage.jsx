// 경로: client/src/pages/AdminPage.jsx
// 수정: 2026-03-17
// - useStore 제거 (관리자 세션은 at_admin_user 에서 직접 읽음)
// - 로그아웃 시 at_admin_token / at_admin_user 제거

import { useState, useEffect } from 'react'
import AdminDashboard    from './admin/AdminDashboard'
import AdminTenants      from './admin/AdminTenants'
import AdminUsers        from './admin/AdminUsers'
import AdminStats        from './admin/AdminStats'
import AdminMonitor      from './admin/AdminMonitor'
import MonitorModal      from './admin/MonitorModal'   // [NEW 2026-07-06] 실시간 통합 모니터링 팝업
import AdminApplications from './admin/AdminApplications'
import AdminAccessPolicy from './admin/AdminAccessPolicy'
import AdminAlimtalk    from './admin/AdminAlimtalk'
import AdminNotices    from './admin/AdminNotices'
import { adminAPI } from '../api/adminApi'
import {
  LayoutDashboard, Building2, Users, BarChart3, Activity,
  LogOut, ChevronRight, Shield, Menu, X, ClipboardList, Lock, Bell, Megaphone
} from 'lucide-react'

const NAV = [
  { id: 'dashboard',    icon: LayoutDashboard, label: '대시보드',       sub: '시스템 현황'   },
  { id: 'tenants',      icon: Building2,       label: '회원사 관리',    sub: '테넌트 정보'   },
  { id: 'users',        icon: Users,           label: '회원 관리',      sub: '계정 관리'     },
  { id: 'applications', icon: ClipboardList,   label: '가입 신청 관리', sub: '일반회원 승인' },
  { id: 'stats',        icon: BarChart3,       label: '통계',           sub: '회원사별 분석' },
  { id: 'monitor',      icon: Activity,        label: '모니터링',       sub: 'ERP·백업·오류' },
  { id: 'access',        icon: Lock,            label: '접근 정책',      sub: '그룹간 권한 설정' },
  { id: 'notices',       icon: Megaphone,       label: '공지사항 관리',  sub: '시스템 공지' },
  { id: 'alimtalk',      icon: Bell,            label: '알림톡 관리',    sub: 'assetTalk 알림' },
]

export default function AdminPage() {
  // 관리자 세션은 at_admin_user 에서 직접 읽음 (useStore 와 완전 분리)
  const user = (() => {
    try { return JSON.parse(localStorage.getItem('at_admin_user') || 'null') } catch { return null }
  })()

  const logout = () => {
    localStorage.removeItem('at_admin_token')
    localStorage.removeItem('at_admin_user')
    window.location.href = '/admin/login'
  }

  const [page, setPage]         = useState('dashboard')
  const [sideOpen, setSideOpen] = useState(false)
  const [pendingCount, setPendingCount] = useState(0)
  const [showMonitor, setShowMonitor] = useState(false)  // [NEW 2026-07-06] 통합 모니터링 팝업

  // 미처리 가입 신청 건수 폴링 (30초마다)
  useEffect(() => {
    const load = async () => {
      try {
        const d = await adminAPI.applications({ status: 'pending' })
        setPendingCount(d.pending || 0)
      } catch {}
    }
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [])
  const current = NAV.find(n => n.id === page) || NAV[0]

  return (
    <div className="h-screen flex overflow-hidden" style={{ fontFamily: "'Noto Sans KR', system-ui, sans-serif", background: '#070d1a', color: '#e2e8f4' }}>

      {/* ── 모바일 오버레이 ── */}
      {sideOpen && (
        <div className="fixed inset-0 z-20 bg-black/60 md:hidden" onClick={() => setSideOpen(false)} />
      )}

      {/* ══ 사이드바 ══ */}
      <aside className={`
        fixed md:static inset-y-0 left-0 z-30 w-60 flex flex-col
        bg-[#0b1424] border-r border-white/5
        transition-transform duration-200
        ${sideOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
      `}>
        {/* 로고 */}
        <div className="flex items-center gap-3 px-5 h-16 border-b border-white/5 flex-shrink-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500
            flex items-center justify-center flex-shrink-0 shadow-lg shadow-amber-500/20">
            <Shield size={15} className="text-white" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold">assetTalk</div>
            <div className="text-[10px] font-bold text-amber-400 uppercase tracking-widest">Admin Console</div>
          </div>
          <button className="md:hidden text-[#5a6a8a] hover:text-white" onClick={() => setSideOpen(false)}>
            <X size={15} />
          </button>
        </div>

        {/* 네비게이션 */}
        <nav className="flex-1 px-3 py-4 flex flex-col gap-1 overflow-y-auto">
          {NAV.map(n => {
            const active = n.id === page
            return (
              <button key={n.id} onClick={() => { setPage(n.id); setSideOpen(false) }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all text-left group
                  ${active
                    ? 'bg-amber-500/10 border border-amber-500/20'
                    : 'hover:bg-white/5 border border-transparent'}`}>
                <n.icon size={15} className={active ? 'text-amber-400' : 'text-[#4a5a7a] group-hover:text-[#7a8aaa]'} />
                <div className="flex-1 min-w-0">
                  <div className={`text-sm font-semibold ${active ? 'text-amber-300' : 'text-[#7a8aaa] group-hover:text-[#a0b0cc]'}`}>
                    {n.label}
                  </div>
                  <div style={{ display:'flex', alignItems:'center', gap:4 }}>
                    <div className="text-[10px] text-[#3a4a6a]">{n.sub}</div>
                    {n.id === 'applications' && pendingCount > 0 && (
                      <span style={{
                        fontSize:9, fontWeight:700, padding:'1px 5px', borderRadius:8,
                        background:'rgba(220,38,38,0.15)', color:'#f87171',
                      }}>{pendingCount}</span>
                    )}
                  </div>
                </div>
                {active && <ChevronRight size={12} className="text-amber-400/60 flex-shrink-0" />}
              </button>
            )
          })}
        </nav>

        {/* 하단 사용자 영역 */}
        <div className="p-4 border-t border-white/5 flex-shrink-0">
          <div className="flex items-center gap-2.5 mb-3">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-amber-400 to-orange-500
              flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
              {user?.username?.charAt(0) || 'A'}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold truncate text-[#e2e8f4]">{user?.username}</div>
              <div className="text-[10px] text-[#4a5a7a] truncate">{user?.email}</div>
            </div>
            <button onClick={logout} title="로그아웃"
              className="w-7 h-7 flex items-center justify-center rounded-lg text-[#4a5a7a]
                hover:bg-red-500/10 hover:text-red-400 transition-all">
              <LogOut size={13} />
            </button>
          </div>
          <button onClick={() => window.location.href = '/chat'}
            className="w-full py-2 rounded-xl text-[11px] font-semibold text-[#4a5a7a]
              border border-white/5 hover:bg-white/5 hover:text-[#a0b0cc] transition-all">
            ← 채팅으로 돌아가기
          </button>
        </div>
      </aside>

      {/* ══ 메인 콘텐츠 ══ */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* 상단 헤더 */}
        <header className="flex items-center gap-4 px-6 h-16 bg-[#0b1424]/90 border-b border-white/5 flex-shrink-0 backdrop-blur-sm">
          <button className="md:hidden text-[#5a6a8a] hover:text-white transition-colors" onClick={() => setSideOpen(true)}>
            <Menu size={20} />
          </button>
          <div>
            <h1 className="text-sm font-bold text-[#e2e8f4]">{current.label}</h1>
            <p className="text-[11px] text-[#4a5a7a]">{current.sub}</p>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span className="text-[10px] font-bold text-[#4a5a7a] hidden sm:block">{user?.tenantName}</span>
            <div className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20">
              <span className="text-[10px] font-bold text-amber-400 tracking-wider">ADMIN</span>
            </div>
          </div>
        </header>

        {/* 콘텐츠 스크롤 영역 */}
        <main className="flex-1 overflow-y-auto p-6">
          {page === 'dashboard'    && <AdminDashboard onNavigate={setPage} onOpenMonitor={() => setShowMonitor(true)} />}
          {page === 'tenants'      && <AdminTenants />}
          {page === 'users'        && <AdminUsers />}
          {page === 'applications' && <AdminApplications />}
          {page === 'stats'        && <AdminStats />}
          {page === 'monitor'      && <AdminMonitor onOpenLive={() => setShowMonitor(true)} />}
          {page === 'access'       && <AdminAccessPolicy />}
          {page === 'notices'      && <AdminNotices />}
          {page === 'alimtalk'     && <AdminAlimtalk />}
        </main>
      </div>

      {/* [NEW 2026-07-06] 실시간 통합 모니터링 팝업 */}
      {showMonitor && <MonitorModal onClose={() => setShowMonitor(false)} />}
    </div>
  )
}