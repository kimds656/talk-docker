// 경로: client/src/pages/AdminPage.jsx
// 수정: 2026-03-17
// - useStore 제거 (관리자 세션은 at_admin_user 에서 직접 읽음)
// - 로그아웃 시 at_admin_token / at_admin_user 제거
// [CHANGE] 테마 — 메일 시스템관리자(/mail/app/admin.html)와 동일한 톤: 네이비 사이드바 + 밝은 본문 + 흰 카드
//          색상은 index.css 의 --ad-* 변수 사용 (pages/admin/* 와 공유)
// [NEW]    '개발환경' 메뉴 그룹 — 개요 / Docker 서비스 / 배포·재기동 / 테이블 구조 / 기술 참조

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
import AdminDevEnv     from './admin/AdminDevEnv'
import { adminAPI } from '../api/adminApi'
import {
  LayoutDashboard, Building2, Users, BarChart3, Activity,
  LogOut, ChevronRight, ChevronDown, Shield, Menu, X, ClipboardList, Lock, Bell, Megaphone,
  Terminal, List,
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
  {
    id: 'dev', icon: Terminal, label: '개발환경', sub: '구조·배포·Docker',
    children: [
      { id: 'dev-overview', label: '개요',          sub: '시스템 구성 개요' },
      { id: 'dev-docker',   label: 'Docker 서비스', sub: 'pgAdmin 등 바로가기' },
      { id: 'dev-deploy',   label: '배포 · 재기동', sub: '빌드/재기동 절차' },
      { id: 'dev-tables',   label: '테이블 구조',   sub: 'DB 스키마' },
      { id: 'dev-ref',      label: '기술 참조',     sub: '스택·포트·경로' },
    ],
  },
]

// id -> { label, sub } (헤더 제목용, 그룹 자식 포함)
const FLAT = NAV.flatMap(n => n.children ? n.children : [n])

export default function AdminPage() {
  // 관리자 세션은 at_admin_user 에서 직접 읽음 (useStore 와 완전 분리)
  const user = (() => {
    try { return JSON.parse(localStorage.getItem('at_admin_user') || 'null') } catch { return null }
  })()

  const logout = () => {
    localStorage.removeItem('at_admin_token')
    localStorage.removeItem('at_admin_user')
    window.location.href = '/talk/sysadmin/login'
  }

  const [page, setPage]         = useState('dashboard')
  const [sideOpen, setSideOpen] = useState(false)
  const [openGroup, setOpenGroup] = useState({ dev: false })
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
  const current = FLAT.find(n => n.id === page) || FLAT[0]
  const go = (id) => { setPage(id); setSideOpen(false) }

  const itemCls = (active) =>
    `w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-left
     ${active ? 'bg-[#2563eb] text-white' : 'text-[#dbe5ff] hover:bg-white/10 hover:text-white'}`

  return (
    <div className="h-screen flex overflow-hidden"
      style={{ fontFamily: "'Noto Sans KR', system-ui, sans-serif", background: 'var(--ad-bg)', color: 'var(--ad-text)' }}>

      {/* ── 모바일 오버레이 ── */}
      {sideOpen && (
        <div className="fixed inset-0 z-20 bg-black/50 md:hidden" onClick={() => setSideOpen(false)} />
      )}

      {/* ══ 사이드바 ══ */}
      <aside className={`
        fixed md:static inset-y-0 left-0 z-30 w-60 flex flex-col
        transition-transform duration-200
        ${sideOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
      `} style={{ background: 'var(--ad-nav)' }}>
        {/* 로고 */}
        <div className="flex items-center gap-3 px-5 h-16 border-b border-white/10 flex-shrink-0">
          <div className="w-8 h-8 rounded-lg bg-[#2563eb] flex items-center justify-center flex-shrink-0">
            <Shield size={15} className="text-white" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold text-white">assetTalk</div>
            <div className="text-[10px] font-bold text-[#8fb0ff] uppercase tracking-widest">Admin Console</div>
          </div>
          <button className="md:hidden text-[#dbe5ff] hover:text-white" onClick={() => setSideOpen(false)}>
            <X size={15} />
          </button>
        </div>

        {/* 네비게이션 */}
        <nav className="flex-1 px-3 py-4 flex flex-col gap-1 overflow-y-auto">
          {NAV.map(n => {
            if (n.children) {
              const groupActive = n.children.some(c => c.id === page)
              const open = openGroup[n.id] || groupActive
              return (
                <div key={n.id}>
                  <button onClick={() => setOpenGroup(s => ({ ...s, [n.id]: !open }))}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-left
                      ${groupActive ? 'text-white' : 'text-[#dbe5ff] hover:bg-white/10 hover:text-white'}`}>
                    <n.icon size={15} className="flex-shrink-0" />
                    <span className="flex-1 text-sm font-semibold">{n.label}</span>
                    {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </button>
                  {open && (
                    <div className="mt-1 mb-1 flex flex-col gap-0.5">
                      {n.children.map(c => (
                        <button key={c.id} onClick={() => go(c.id)}
                          className={`w-full flex items-center gap-3 pl-9 pr-3 py-2 rounded-lg transition-all text-left
                            ${c.id === page ? 'bg-[#2563eb] text-white' : 'text-[#dbe5ff] hover:bg-white/10 hover:text-white'}`}>
                          <List size={13} className="flex-shrink-0 opacity-80" />
                          <span className="text-[13px] font-medium">{c.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            }
            const active = n.id === page
            return (
              <button key={n.id} onClick={() => go(n.id)} className={itemCls(active)}>
                <n.icon size={15} className="flex-shrink-0" />
                <div className="flex-1 min-w-0 flex items-center gap-2">
                  <span className="text-sm font-semibold">{n.label}</span>
                  {n.id === 'applications' && pendingCount > 0 && (
                    <span style={{
                      fontSize:9, fontWeight:700, padding:'1px 6px', borderRadius:8,
                      background:'#ef4444', color:'#fff',
                    }}>{pendingCount}</span>
                  )}
                </div>
              </button>
            )
          })}
        </nav>

        {/* 하단 사용자 영역 */}
        <div className="p-4 border-t border-white/10 flex-shrink-0">
          <div className="flex items-center gap-2.5 mb-3 rounded-xl bg-white/5 p-2.5">
            <div className="w-8 h-8 rounded-full bg-[#2563eb] flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
              {user?.username?.charAt(0) || 'A'}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold truncate text-white">{user?.username}</div>
              <div className="text-[10px] text-[#b8c4e6] truncate">{user?.email}</div>
            </div>
            <button onClick={logout} title="로그아웃"
              className="w-7 h-7 flex items-center justify-center rounded-lg text-[#dbe5ff]
                hover:bg-red-500/20 hover:text-red-300 transition-all">
              <LogOut size={13} />
            </button>
          </div>
          <button onClick={() => window.location.href = '/talk/chat'}
            className="w-full py-2 rounded-lg text-[11px] font-semibold text-[#dbe5ff]
              border border-white/15 hover:bg-white/10 hover:text-white transition-all">
            ← 채팅으로 돌아가기
          </button>
        </div>
      </aside>

      {/* ══ 메인 콘텐츠 ══ */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* 상단 헤더 */}
        <header className="flex items-center gap-4 px-6 h-16 flex-shrink-0 border-b"
          style={{ background: 'var(--ad-card)', borderColor: 'rgba(15,23,42,0.08)' }}>
          <button className="md:hidden transition-colors" style={{ color: 'var(--ad-muted)' }} onClick={() => setSideOpen(true)}>
            <Menu size={20} />
          </button>
          <div>
            <h1 className="text-sm font-bold" style={{ color: 'var(--ad-text)' }}>{current.label}</h1>
            <p className="text-[11px]" style={{ color: 'var(--ad-sub)' }}>{current.sub}</p>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span className="text-[10px] font-bold hidden sm:block" style={{ color: 'var(--ad-sub)' }}>{user?.tenantName}</span>
            <div className="px-2.5 py-1 rounded-lg bg-[#eff6ff] border border-[#bfdbfe]">
              <span className="text-[10px] font-bold text-[#2563eb] tracking-wider">ADMIN</span>
            </div>
          </div>
        </header>

        {/* 콘텐츠 스크롤 영역 */}
        <main className="flex-1 overflow-y-auto p-6 ad-main">
          {page === 'dashboard'    && <AdminDashboard onNavigate={setPage} onOpenMonitor={() => setShowMonitor(true)} />}
          {page === 'tenants'      && <AdminTenants />}
          {page === 'users'        && <AdminUsers />}
          {page === 'applications' && <AdminApplications />}
          {page === 'stats'        && <AdminStats />}
          {page === 'monitor'      && <AdminMonitor onOpenLive={() => setShowMonitor(true)} />}
          {page === 'access'       && <AdminAccessPolicy />}
          {page === 'notices'      && <AdminNotices />}
          {page === 'alimtalk'     && <AdminAlimtalk />}
          {page.startsWith('dev-') && <AdminDevEnv section={page} />}
        </main>
      </div>

      {/* [NEW 2026-07-06] 실시간 통합 모니터링 팝업 */}
      {showMonitor && <MonitorModal onClose={() => setShowMonitor(false)} />}
    </div>
  )
}
