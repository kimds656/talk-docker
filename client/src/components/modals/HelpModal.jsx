// 경로: client/src/components/modals/HelpModal.jsx
// 수정: 2026-05-11 — 현행화
// - 첨부 메뉴 8종 (사진/카메라/파일/위치/연락처/일정/쪽지/투표) 반영
// - 투표 기능 추가
// - 알림 탭 (전체/미응답/종료됨) + 툴바 반영
// - 주소록 탭 (전체/대기중) + 필터칩 반영
// - 상태 메시지 프리셋 및 자동해제 반영
// - 메모 섹션 → 상태 메시지로 교체
// 수정: 2026-09-01 — 앱 설치 화면 개편
// - 안드로이드 / iOS / 데스크톱 을 탭으로 분리 (세로 스크롤 제거)
// - iOS 오픈 → 설치 가능 모드로 전환 (QR + App Store 버튼 활성화)
// - APP_STORE_URL 실제 ID(6777901864) 반영 — Unlisted 배포도 동일 URL 사용
// - PLAY_STORE_URL 패키지명 정정 (com.kfs.assettalk → com.kfs.assettalk.app)

import { useState } from 'react'
import { APP_VERSION_FULL } from '../../version'
import {
  X, MessageCircle, UserPlus, ChevronRight, ChevronDown,
  Building2, QrCode, HelpCircle, UserX, Video,
  Bell, Users, Info, Mail, Megaphone
} from 'lucide-react'

const SECTIONS = [
  // ── 좌측 메뉴 순서로 구성: 주소록 → 채팅 → 쪽지 → 공지 → 알림 → 계정 관리 ──

  // 시스템 소개 (최상단 인트로)
  {
    id: 'about', icon: Info, title: '시스템 소개',
    customRender: true,
    items: [],
  },

  // ① 주소록 ─────────────────────────────────────────────
  {
    id: 'addressbook', icon: Users, title: '주소록',
    items: [
      {
        q: '주소록 구성 (전체 · 내부 · 협업)',
        a: `좌측 메뉴 👥 주소록\n\n상단 탭:\n• 전체: 내부 + 협업 합산\n• 내부: 같은 회사(사내) 임직원\n• 협업: 외부 협력사·파트너 (외부 공개된 사람만)\n\n• 회사(테넌트)별 그룹으로 정리되어 표시됩니다.\n• 배지로 관계를 구분합니다: 사내 / 협업 / 파트너 / 비회원(게스트)`
      },
      {
        q: '회원 유형 (사내 · 협업 · 파트너 · 비회원)',
        a: `• 사내: 같은 회사 ERP 임직원 — 수락 없이 즉시 대화\n• 협업: 다른 ERP 회사 임직원 — 외부 공개 시 검색·대화 가능\n• 파트너: ERP 없이 이메일 초대로 가입한 외부 협력사 직원\n• 비회원(게스트): 1회용 링크로 입장한 임시 참여자\n\nℹ️ 파트너·비회원은 먼저 대화를 시작하거나 남을 초대할 수 없고, ERP 회원이 초대한 방에서만 참여합니다.`
      },
      {
        q: '프로필 팝업 · 대화 시작',
        a: `이름 클릭 → 프로필 팝업\n\n• 대화하기: 바로 1:1 채팅 시작\n• 쪽지: 쪽지 작성 화면으로 이동\n• 요청 취소: 보낸 대화 요청 취소\n\n💡 이름·회사·부서로 검색(🔍)한 뒤 클릭하면 바로 대화를 시작할 수 있습니다.`
      },
      {
        q: '외부 공개와 협업 주소록 노출',
        a: `협업 주소록에는 "외부 공개"로 설정된 사람만 보입니다.\n\n• 회사(테넌트)가 외부 공개 상태여야 하고,\n• 본인도 환경설정 → 프로필 → [내 정보 외부 공개]가 켜져 있어야\n  타사·파트너 주소록에 표시됩니다.\n\n※ 회사가 외부 비공개이면 개인 토글은 자동 비활성화됩니다.`
      },
      {
        q: 'ERP 연동 (사내 회원 로그인)',
        a: `ERP에 등록된 임직원은 별도 가입 없이 ERP 이메일·비밀번호로 로그인합니다.\n\n• 신규 입사자: 다음 동기화 후 자동 활성화\n• 동기화: 매일 01:00 · 13:00 자동 실행\n• 퇴사자: ERP 퇴사 처리 후 다음 동기화 시 자동 비활성화\n\n※ 비밀번호는 ERP 계정과 동일하게 유지됩니다. 변경은 ERP 시스템에서 진행해 주세요.`
      },
      {
        q: '파트너 회원 초대 · 가입',
        a: `ERP 회원이 이메일로 외부 협력사 직원을 초대합니다.\n\n① 초대 이메일의 [가입하기] 링크 클릭\n② 이름·비밀번호 설정 → 가입\n③ 관리자 승인 후 로그인\n\n한 계정으로 여러 회사와 협업 대화가 가능합니다.`
      },
    ],
  },

  // ② 채팅 (통화·원격강의 포함) ───────────────────────────
  {
    id: 'chat', icon: MessageCircle, title: '채팅',
    items: [
      {
        q: '채팅 목록 · 필터',
        a: `좌측 메뉴 💬 채팅\n\n상단 필터:\n• 읽음: 전체 / 안읽음\n• 범위: 전체 / 사내 / 협업\n\n• 최근 대화 순 정렬, 안 읽은 메시지는 배지로 표시\n• 🔍 검색으로 방 이름·상대 이름을 찾을 수 있습니다.`
      },
      {
        q: '1:1 채팅 시작',
        a: `① 주소록 → 상대 클릭 → [대화하기]\n② 채팅 패널 [+] → [1:1 채팅]\n\n• 사내: 수락 없이 즉시 시작\n• 협업/파트너: 대화 시작 시 자동 연결`
      },
      {
        q: '그룹채팅 만들기 · 멤버 초대',
        a: `① 채팅 패널 [+] → [그룹방]\n② 방 이름 입력 → 멤버 선택 → [만들기]\n\n생성 후: 대화방관리 → 멤버 [+ 초대]\n🔗 비회원(게스트)은 [비회원 링크]로 1회용 초대 링크를 만들어 초대합니다.`
      },
      {
        q: '대화방관리 (헤더 ≡ 더보기)',
        a: `채팅창 우측 상단 ≡ → 대화방관리\n\n👥 멤버 — 참여자 목록 · [+ 초대]\n🔗 비회원 링크 — 1회용 게스트 초대 링크\n🖼 사진/동영상/파일 — 방에 공유된 첨부 모아보기\n🔔 알림 설정 — 이 방 알림·소리\n⚙ 방 설정 — 방 사진·이름 변경(방장)\n🚪 채팅방 나가기`
      },
      {
        q: '비회원 링크 (1회용 초대)',
        a: `대화방관리 → [비회원 링크]\n\n• 유효 시간 선택: 24시간 / 3일 / 7일\n• [링크 복사]로 공유 → 계정 없이 1회 입장\n• 링크를 받은 로그인 회원이 앱/웹에서 클릭하면 해당 방에 바로 참여됩니다.`
      },
      {
        q: '메시지 · 첨부 · 시스템 메시지',
        a: `입력창 [+] 첨부: 사진 · 동영상 · 파일 (모바일: 카메라·위치·연락처 등)\n\n• 답장·전달·복사·삭제: 메시지 우클릭(모바일: 길게 누르기)\n• 이미지·동영상 미리보기, 파일 다운로드 지원\n• 입장·초대 등 시스템 메시지는 가운데 정렬로 표시됩니다.`
      },
      {
        q: '음성 통화',
        a: `채팅 헤더의 📞 통화 → 음성 통화 시작\n\n• 상대에게 통화 초대가 전송됩니다.\n• 통화 중 마이크·스피커 전환 가능\n※ HTTPS 환경에서만 마이크를 사용할 수 있습니다.`
      },
      {
        q: '원격강의 (다자간 화상)',
        a: `채팅 헤더의 🖥 원격강의 → 화상 강의/회의 시작\n\n• 방 멤버 누구나 참여, 시작한 사람이 호스트\n• 화면 공유 · 카메라 ON/OFF(음성 전용) · 채팅 동시 사용\n• 녹취: 자동 / 동의 방식 (AES-256-GCM 암호화 저장, 관리자 페이지에서 관리)\n\n※ HTTPS 환경에서만 카메라·마이크 사용 가능`
      },
    ],
  },

  // ③ 쪽지 ───────────────────────────────────────────────
  {
    id: 'note', icon: Mail, title: '쪽지',
    items: [
      {
        q: '쪽지란?',
        a: `실시간 채팅과 별개로 특정 상대에게 남기는 메모형 메시지입니다.\n좌측 메뉴 ✉ 쪽지에서 주고받은 쪽지를 확인합니다.`
      },
      {
        q: '쪽지 보내기',
        a: `✉ 쪽지 → [쪽지 작성] → 수신자 검색 후 전송\n또는 주소록/프로필 팝업 → [쪽지]\n\n• 여러 수신자에게 동시 발송 가능\n• 읽지 않은 쪽지는 배지로 표시됩니다.`
      },
      {
        q: '쪽지 알림',
        a: `쪽지 수신 시 알림과 배지로 표시됩니다.\n환경설정 → 알림에서 쪽지 알림을 개별로 켜고 끌 수 있습니다.`
      },
    ],
  },

  // ④ 공지 ───────────────────────────────────────────────
  {
    id: 'notice', icon: Megaphone, title: '공지',
    items: [
      {
        q: '공지사항 확인',
        a: `좌측 메뉴 📢 공지에서 시스템·관리자 공지사항을 확인합니다.\n\n• 목록: 공지 배지 + 작성자 + 날짜 / 제목\n• 항목을 클릭하면 내용이 열리고 읽음 처리됩니다.\n• 안 읽은 공지는 좌측 메뉴에 배지로 표시됩니다.`
      },
      {
        q: '공지 알림',
        a: `새 공지가 등록되면 알림으로 안내됩니다.\n시스템 점검·정책 변경 등 중요한 안내가 게시되니 주기적으로 확인하세요.`
      },
    ],
  },

  // ⑤ 알림 ───────────────────────────────────────────────
  {
    id: 'alarm', icon: Bell, title: '알림',
    items: [
      {
        q: '알림 화면 구성',
        a: `좌측 메뉴 🔔 알림\n\n탭: 전체 / 미응답 / 종료됨\n사이드 필터: 강의 초대 / 통화 / 파트너 초대 등\n\n• 미응답: 아직 수락/거절하지 않은 초대·요청\n• 종료됨: 시간 초과·거절·취소된 알림 (체크 후 일괄 삭제)`
      },
      {
        q: '알림 카드 수락 · 거절',
        a: `미응답 카드(빨간 배지):\n• [수락] — 채팅 요청·파트너 초대·통화/강의 참여\n• [거절] — 거절 처리 후 종료됨으로 이동\n\n종료됨 카드는 체크박스로 선택 후 [삭제]할 수 있습니다.`
      },
      {
        q: '알림 설정',
        a: `환경설정 → [알림]\n\n• 메시지·쪽지·초대 수신음\n• 브라우저 푸시 알림(창이 비활성일 때도 수신)\n• 항목별 ON/OFF\n\n특정 방만 끄려면: 대화방관리 → 알림 설정\n📱 iPhone은 Safari → 공유 → 홈 화면에 추가 후 앱으로 실행해야 알림이 작동합니다.`
      },
    ],
  },

  // ⑥ 계정 관리 (좌측 하단 프로필) ────────────────────────
  {
    id: 'account', icon: UserX, title: '계정 관리',
    items: [
      {
        q: '환경설정 메뉴 구성',
        a: `좌측 하단 프로필 → 환경설정\n\n• 프로필 — 사진·이름·상태 메시지·외부 공개(ERP)\n• 보안 — 비밀번호 변경\n• 화면 — 테마·글자 크기\n• 채팅 — Enter 전송, 이미지 미리보기 등\n• 알림 — 수신음·푸시·항목별 ON/OFF\n• 차단 목록 — 차단 해제\n• 계정탈퇴\n\n※ 약관·개인정보처리방침은 [앱 설치] 화면 하단에서 확인할 수 있습니다.`
      },
      {
        q: '프로필 변경',
        a: `환경설정 → [프로필]\n\n• 사진: 아바타 클릭 → 즉시 저장\n• 이름: 수정 후 Enter/포커스 이동 → 자동 저장\n\n변경된 프로필은 모든 채팅방에 즉시 반영됩니다.`
      },
      {
        q: '상태 메시지 설정',
        a: `환경설정 → 프로필 → 상태 메시지 (또는 프로필 영역 클릭)\n\n빠른 프리셋: 외근 중 · 미팅 중 · 식사 중 · 집중 모드 · 휴가 중 · 업무 중 · 재택 근무\n• 직접 입력(최대 80자) · 자동 해제(30분~이번 주)\n• 상태 메시지는 주소록·채팅 목록에서 다른 사람에게 표시됩니다.`
      },
      {
        q: '비밀번호 변경',
        a: `환경설정 → [보안] → 현재 비밀번호 입력 후 새 비밀번호 설정\n\n• 8자 이상\n※ ERP 연동 계정도 별도 비밀번호를 변경할 수 있습니다.`
      },
      {
        q: '차단 목록 관리',
        a: `환경설정 → [차단 목록]\n\n• 내가 차단한 사용자 목록 확인\n• [차단 해제]로 즉시 해제`
      },
      {
        q: '회원 탈퇴',
        a: `환경설정 → [계정탈퇴] → [탈퇴 신청하기]\n\n• 파트너 회원: 비밀번호 확인 후 즉시 삭제\n• 일반 회원: 신청 접수 → 관리자 승인 후 삭제\n• ERP 회원: 엣셋톡(assetTalk) 자체 탈퇴 불가 (인사팀 통해 처리)\n\n탈퇴 시 채팅·쪽지·파일이 모두 삭제되며 복구할 수 없습니다.`
      },
    ],
  },
]

// [REMOVED 2026-04-24] MOB_TABS 제거 — 모바일 하단 탭바 대신 상단 Flex-wrap Pill 사용

function AccordionItem({ item }) {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ borderBottom: '.5px solid var(--border)' }}>
      <button
        onClick={() => setOpen(v => !v)}
        style={{ width:'100%', display:'flex', alignItems:'center', justifyContent:'space-between',
          padding:'11px 16px', background: open ? 'var(--accent-light)' : 'none',
          border:'none', cursor:'pointer', textAlign:'left', gap:8 }}>
        <span style={{ fontSize:13, fontWeight:600, color:'var(--text-1)', flex:1, lineHeight:1.4 }}>{item.q}</span>
        {open
          ? <ChevronDown size={14} style={{ color:'var(--accent)', flexShrink:0 }} />
          : <ChevronRight size={14} style={{ color:'var(--text-4)', flexShrink:0 }} />}
      </button>
      {open && (
        <div style={{ padding:'0 16px 14px', fontSize:12.5, color:'var(--text-3)',
          lineHeight:1.85, whiteSpace:'pre-wrap', background:'var(--search-bg)' }}>
          {item.a}
        </div>
      )}
    </div>
  )
}

function SectionBody({ section }) {
  // [REFACTOR 2026-04-24] 섹션 내부 헤더 제거 — 메인 레이아웃이 헤더 제공
  // [NEW 2026-04-24] about 섹션은 AboutSection으로 커스텀 렌더링
  if (section.customRender && section.id === 'about') {
    return <AboutSection />
  }
  return (
    <div style={{ padding:'8px 0' }}>
      {section.items.map((item, i) => <AccordionItem key={i} item={item} />)}
    </div>
  )
}

// ── [NEW 2026-04-24] assetTalk 소개 섹션 ────────────────────────────
function AboutSection() {
  return (
    <div style={{ padding:'20px 16px 20px' }}>

      {/* 히어로 — 로고 + 제목을 가로 정렬 */}
      <div style={{ display:'flex', alignItems:'center', gap:16,
        padding:'4px 0 20px' }}>
        <img src={`${import.meta.env.BASE_URL}logo-192.png`} alt="assetTalk"
          style={{ width:72, height:72, borderRadius:16, flexShrink:0,
            objectFit:'cover',
            boxShadow:'0 4px 16px rgba(37,99,235,0.2)' }}
          onError={e => { e.target.style.display='none' }}
        />
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontSize:20, fontWeight:700, color:'var(--text-1)',
            marginBottom:4, letterSpacing:-0.3 }}>
            엣셋톡
          </div>
          <div style={{ fontSize:12, color:'var(--text-4)', lineHeight:1.5 }}>
            업무용 통합 메신저
          </div>
        </div>
      </div>

      {/* 간략 소개 — 쉬운 용어로 */}
      <div style={{ padding:'14px 16px', background:'var(--search-bg, #fafbfc)',
        border:'.5px solid var(--border)', borderRadius:10,
        fontSize:12.5, color:'var(--text-2)', lineHeight:1.85, marginBottom:16 }}>
        회사 동료·거래처·고객과 안전하게 소통할 수 있는 업무용 메신저입니다.
        채팅, 쪽지, 원격강의까지 한 화면에서 편리하게 이용하세요.
      </div>

      {/* 정보 */}
      <div style={{ display:'flex', flexDirection:'column', gap:2,
        fontSize:11.5, color:'var(--text-3)', lineHeight:2 }}>
        <div style={{ display:'flex', justifyContent:'space-between' }}>
          <span style={{ color:'var(--text-4)' }}>버전</span>
          <span>v{APP_VERSION_FULL}</span>
        </div>
        <div style={{ display:'flex', justifyContent:'space-between' }}>
          <span style={{ color:'var(--text-4)' }}>공급사</span>
          <span>한국펀드서비스(주)</span>
        </div>
        <div style={{ display:'flex', justifyContent:'space-between' }}>
          <span style={{ color:'var(--text-4)' }}>저작권</span>
          <span>© 2026 한국펀드서비스(주)</span>
        </div>
      </div>

    </div>
  )
}

// 플랫폼 QR — 전용 이미지(qr-android.png / qr-ios.png)를 표시. 파일이 없으면 'QR 준비 중' 안내.
//   (공용 qr.png 폴백은 사용하지 않음)
function PlatformQR({ src, alt }) {
  const [broken, setBroken] = useState(false)
  if (broken || !src) {
    return (
      <div style={{ width:150, height:150, margin:'0 auto', borderRadius:12,
        border:'1.5px dashed var(--border)', background:'var(--search-bg)',
        display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:8 }}>
        <QrCode size={40} style={{ color:'var(--text-4)' }} />
        <span style={{ fontSize:11, color:'var(--text-4)', textAlign:'center' }}>QR 준비 중</span>
      </div>
    )
  }
  return (
    <img src={src} alt={alt} onError={() => setBroken(true)}
      style={{ width:150, height:150, margin:'0 auto', display:'block', borderRadius:12,
        border:'.5px solid var(--border)', padding:8, background:'#fff' }} />
  )
}

function QRSection() {
  // [NEW 2026-09-01] 플랫폼 탭 — 접속 기기에 맞는 탭을 기본 선택 (PC는 android)
  const [tab, setTab] = useState(() => {
    if (typeof navigator === 'undefined') return 'android'
    const ua = navigator.userAgent || ''
    if (/iPhone|iPad|iPod/i.test(ua)) return 'ios'
    if (/Android/i.test(ua))          return 'android'
    return 'android'   // ← PC 기본값. 'desktop' 으로 바꾸면 데스크톱 탭이 먼저 열림
  })

  const qrAndroid = `${import.meta.env.BASE_URL}qr-android.png`
  const qrIos     = `${import.meta.env.BASE_URL}qr-ios.png`
  // 스토어/다운로드 링크 — MobileAppRedirect.jsx 와 동일하게 유지
  const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.kfs.assettalk.app'
  // [CHANGE 2026-09-01] Unlisted App Distribution 도 App Store 정식 등록 상태이므로 표준 URL 사용
  const APP_STORE_URL  = 'https://apps.apple.com/app/id6777901864'
  const DESKTOP_URL    = '/talk/public/downloads/Desktop-assetTalk.exe'
  // [NEW 2026-07-15] 무설치(압축 해제형) 배포본 — 설치 권한이 없거나 exe 실행이 차단된 환경용
  const DESKTOP_ZIP_URL = '/talk/public/downloads/Desktop-assetTalk.zip'

  const card   = { border:'.5px solid var(--border)', borderRadius:14, padding:'18px 16px',
    width:'100%', boxSizing:'border-box', background:'var(--bg-surface, #fff)' }
  const head   = (color) => ({ display:'flex', alignItems:'center', gap:8,
    fontSize:13.5, fontWeight:700, color, marginBottom:14 })
  const btn    = (bg) => ({ display:'flex', alignItems:'center', justifyContent:'center', gap:9,
    width:'100%', boxSizing:'border-box', padding:'11px 14px', borderRadius:10, textDecoration:'none',
    background:bg, color:'#fff', fontSize:13, fontWeight:600, marginTop:12 })
  // [NEW 2026-07-15] 보조(무설치 zip) 버튼 — 외곽선 스타일로 주 버튼(.exe)과 구분
  const btnOutline = (color) => ({ display:'flex', alignItems:'center', justifyContent:'center', gap:9,
    width:'100%', boxSizing:'border-box', padding:'11px 14px', borderRadius:10, textDecoration:'none',
    background:'transparent', color, fontSize:13, fontWeight:600, marginTop:9,
    border:`1px solid ${color}` })
  const hint   = { fontSize:12, color:'var(--text-3)', textAlign:'center', lineHeight:1.7, margin:'12px 0 0' }
  const pwa    = { fontSize:11.5, color:'var(--text-4)', textAlign:'center', lineHeight:1.6, margin:'8px 0 0' }
  // [NEW 2026-09-01] 플랫폼 탭바 — 세그먼트 컨트롤 스타일
  const tabBar = { display:'grid', gridTemplateColumns:'repeat(3, minmax(0,1fr))', gap:5,
    background:'var(--search-bg)', padding:4, borderRadius:11, marginBottom:14 }
  const tabBtn = (on) => ({ display:'flex', alignItems:'center', justifyContent:'center', gap:6,
    padding:'9px 6px', border:'none', borderRadius:8, cursor:'pointer',
    background: on ? 'var(--bg-surface, #fff)' : 'transparent',
    boxShadow:  on ? '0 0 0 .5px var(--border)' : 'none',
    color:      on ? 'var(--text-1)' : 'var(--text-3)',
    fontSize:12.5, fontWeight: on ? 700 : 500, fontFamily:'inherit',
    transition:'background .12s, color .12s' })

  const QR = ({ src, alt }) => <PlatformQR src={src} alt={alt} />

  const ANDROID_ICON = (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M3.6 2.3a1 1 0 00-.4.8v17.8a1 1 0 00.4.8l.1.1L13 12 3.7 2.2l-.1.1zM16.8 8.8l-2.6-1.5-2.9 2.9 2.9 2.9 2.6-1.5c.9-.5.9-1.8 0-2.8zM4.6 2.1l8.9 5.1 2.3-2.3-9.6-5.5a1 1 0 00-1.6.4l-.1.3zM4.6 21.9l11.2-6.5-2.3-2.3-8.9 5.1.1.3a1 1 0 001.6.4z"/></svg>
  )
  const APPLE_ICON = (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M16.4 12.6c0-2.2 1.8-3.3 1.9-3.3-1-1.5-2.6-1.7-3.2-1.7-1.4-.1-2.6.8-3.3.8-.7 0-1.7-.8-2.8-.8-1.4 0-2.8.8-3.5 2.1-1.5 2.6-.4 6.4 1.1 8.5.7 1 1.5 2.2 2.6 2.1 1-.04 1.4-.7 2.7-.7 1.2 0 1.6.7 2.7.6 1.1 0 1.8-1 2.5-2 .8-1.2 1.1-2.3 1.1-2.4-.02-.01-2.1-.8-2.1-3.1zM14.3 6.1c.6-.7 1-1.7.9-2.7-.9.04-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .07 1.9-.5 2.5-1.2z"/></svg>
  )
  const DESKTOP_ICON = (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
  )

  return (
    <div style={{ padding:'20px 16px', display:'flex', flexDirection:'column', gap:14 }}>

      {/* [NEW 2026-09-01] 플랫폼 탭바 */}
      <div style={tabBar} role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'android'}
          onClick={() => setTab('android')} style={tabBtn(tab === 'android')}>
          {ANDROID_ICON} 안드로이드
        </button>
        <button type="button" role="tab" aria-selected={tab === 'ios'}
          onClick={() => setTab('ios')} style={tabBtn(tab === 'ios')}>
          {APPLE_ICON} iOS
        </button>
        <button type="button" role="tab" aria-selected={tab === 'desktop'}
          onClick={() => setTab('desktop')} style={tabBtn(tab === 'desktop')}>
          {DESKTOP_ICON} 데스크톱
        </button>
      </div>

      {/* 안드로이드 — 오픈 (활성) */}
      {tab === 'android' && (
        <div style={card}>
          <div style={head('#01875F')}>{ANDROID_ICON} 안드로이드 (Android)</div>
          <QR src={qrAndroid} alt="Android 설치 QR" />
          <p style={hint}>휴대폰 카메라로 QR을 스캔하여 설치하세요.</p>
          <a href={PLAY_STORE_URL} target="_blank" rel="noreferrer" style={btnOutline('#01875F')}>
            {ANDROID_ICON} Play 스토어에서 열기
          </a>
        </div>
      )}

      {/* [CHANGE 2026-09-01] iOS — 오픈 (활성) */}
      {tab === 'ios' && (
        <div style={card}>
          <div style={head('#0B0B0B')}>{APPLE_ICON} iOS (iPhone · iPad)</div>
          <QR src={qrIos} alt="iOS 설치 QR" />
          <p style={hint}>휴대폰 카메라로 QR을 스캔하여 설치하세요.</p>
          <a href={APP_STORE_URL} target="_blank" rel="noreferrer" style={btnOutline('#0B0B0B')}>
            {APPLE_ICON} App Store에서 열기
          </a>
        </div>
      )}

      {/* Desktop — 설치 파일 다운로드 */}
      {tab === 'desktop' && (
        <div style={card}>
          <div style={head('var(--accent)')}>{DESKTOP_ICON} 데스크톱 (Windows)</div>
          {/* [CHANGE 2026-07-15] exe · zip 두 버튼을 가로로 나란히 배치 */}
          <div style={{ display:'flex', gap:9, marginTop:12 }}>
            <a href={DESKTOP_URL} download style={{ ...btn('var(--accent)'), marginTop:0, flex:1 }}>
              {DESKTOP_ICON} 설치본 (.exe)
            </a>
            {/* 압축본(zip) 배포본 — 설치 권한 없는 PC / exe 차단 환경 대비 */}
            <a href={DESKTOP_ZIP_URL} download style={{ ...btnOutline('var(--accent)'), marginTop:0, flex:1 }}>
              {DESKTOP_ICON} 압축본 (.zip)
            </a>
          </div>
          <p style={hint}>설치본(.exe)은 실행하면 자동 설치됩니다.<br/>
            압축본(.zip)은 압축을 푼 뒤 폴더 안의 실행 파일로 바로 사용할 수 있습니다.</p>
          <p style={pwa}>또는 Chrome 주소창 우측의 설치 아이콘으로 웹앱 설치 가능</p>
        </div>
      )}

      {/* 약관·정책 링크 */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:14, width:'100%',
        marginTop:2, fontSize:12 }}>
        <a href="https://talk.k-fs.co.kr:50443/talk/public/legal/privacy.html" target="_blank" rel="noreferrer"
          style={{ color:'var(--text-2)', textDecoration:'none', fontWeight:500 }}>
          개인정보처리방침
        </a>
        <span style={{ width:1, height:11, background:'var(--border-s)' }} />
        <a href="https://talk.k-fs.co.kr:50443/talk/public/legal/terms.html" target="_blank" rel="noreferrer"
          style={{ color:'var(--text-2)', textDecoration:'none', fontWeight:500 }}>
          이용약관
        </a>
      </div>
    </div>
  )
}

export default function HelpModal({ onClose }) {
  const [activeSection, setActiveSection] = useState('about')
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 767
  const activeData = SECTIONS.find(s => s.id === activeSection)
  const activeIsQR = activeSection === 'qr'

  // 섹션 타이틀/아이콘 결정
  const activeTitle = activeIsQR ? '앱 설치' : (activeData?.title || '')
  const ActiveIcon  = activeIsQR ? QrCode : (activeData?.icon || HelpCircle)

  return (
      <div style={{ background:'var(--bg-surface, #fff)',
        width:'100%', height:'100%',
        display:'flex', flexDirection:'column',
        overflow:'hidden' }}>

        {/* [REDESIGN 2026-04-24]
            - 데스크톱: 좌측 사이드 탭 + 우측 컨텐츠(헤더·본문·푸터)
            - 모바일: 상단 Flex-wrap Pill + 섹션 헤더 + 스크롤 본문 + 푸터
        */}

        {isMobile ? (
          /* ═══ 모바일 레이아웃 ═══ */
          <>
            {/* Flex-wrap Pill 탭 */}
            <div style={{ padding:'10px 12px', borderBottom:'.5px solid var(--border)',
              background:'var(--bg-surface, #fff)', flexShrink:0 }}>
              <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
                {SECTIONS.map(s => {
                  const isOn = activeSection === s.id
                  return (
                    <button key={s.id} onClick={() => setActiveSection(s.id)}
                      style={{
                        padding:'6px 11px', borderRadius:14,
                        border: isOn ? 'none' : '.5px solid var(--border)',
                        background: isOn ? 'var(--accent)' : 'var(--bg-surface, #fff)',
                        fontSize:11, fontWeight: isOn ? 700 : 500,
                        color: isOn ? '#fff' : 'var(--text-3)',
                        cursor:'pointer', fontFamily:'inherit', whiteSpace:'nowrap',
                        transition:'background .12s, color .12s',
                      }}>
                      {s.title}
                    </button>
                  )
                })}
                <button onClick={() => setActiveSection('qr')}
                  style={{
                    padding:'6px 11px', borderRadius:14,
                    border: activeIsQR ? 'none' : '.5px solid var(--border)',
                    background: activeIsQR ? 'var(--accent)' : 'var(--bg-surface, #fff)',
                    fontSize:11, fontWeight: activeIsQR ? 700 : 500,
                    color: activeIsQR ? '#fff' : 'var(--text-3)',
                    cursor:'pointer', fontFamily:'inherit', whiteSpace:'nowrap',
                  }}>
                  앱 설치
                </button>
              </div>
            </div>

            {/* 섹션 헤더 */}
            <div style={{ padding:'12px 14px 8px', flexShrink:0 }}>
              <div style={{ display:'flex', alignItems:'center', gap:7 }}>
                <ActiveIcon size={15} style={{ color:'var(--accent)' }} />
                <span style={{ fontSize:13.5, fontWeight:700, color:'var(--text-1)' }}>{activeTitle}</span>
              </div>
            </div>

            {/* 본문 (스크롤) */}
            <div style={{ flex:1, overflowY:'auto', padding:'0 10px 12px' }}>
              {activeIsQR
                ? <QRSection />
                : activeData ? <SectionBody section={activeData} /> : null}
            </div>

            {/* 고정 푸터 */}
            <div style={{ padding:'8px 14px', borderTop:'.5px solid var(--border)', flexShrink:0,
              display:'flex', justifyContent:'space-between', alignItems:'center',
              background:'var(--search-bg, #fafbfc)',
              paddingBottom:'calc(8px + env(safe-area-inset-bottom, 0px))' }}>
              <span style={{ fontSize:10, color:'var(--text-4)' }}>v{APP_VERSION_FULL} · © 2026</span>
              <span style={{ fontSize:10, color:'var(--text-4)' }}>한국펀드서비스</span>
            </div>
          </>
        ) : (
          /* ═══ 데스크톱 레이아웃 — 좌측 사이드 탭 + 우측 컨텐츠 ═══ */
          <div style={{ flex:1, display:'flex', overflow:'hidden' }}>
            {/* 좌측 사이드 탭 (180px) */}
            <aside style={{ width:180, borderRight:'.5px solid var(--border)',
              background:'var(--search-bg, #fafbfc)', display:'flex', flexDirection:'column',
              overflowY:'auto', flexShrink:0 }}>
              <nav style={{ padding:'10px 8px', display:'flex', flexDirection:'column', gap:2 }}>
                {SECTIONS.map(s => {
                  const isOn = activeSection === s.id
                  return (
                    <button key={s.id} onClick={() => setActiveSection(s.id)}
                      style={{
                        display:'flex', alignItems:'center', gap:9,
                        padding:'9px 10px', borderRadius:7, border:'none',
                        background: isOn ? 'rgba(38,93,166,0.08)' : 'transparent',
                        cursor:'pointer', fontSize:12,
                        fontWeight: isOn ? 700 : 500,
                        color: isOn ? 'var(--accent)' : 'var(--text-2)',
                        textAlign:'left', fontFamily:'inherit',
                        transition:'background .12s, color .12s',
                      }}
                      onMouseEnter={e => !isOn && (e.currentTarget.style.background = 'rgba(0,0,0,0.04)')}
                      onMouseLeave={e => !isOn && (e.currentTarget.style.background = 'transparent')}>
                      <s.icon size={14} style={{ flexShrink:0 }} />
                      {s.title}
                    </button>
                  )
                })}
                <div style={{ height:1, background:'var(--border)', margin:'6px 4px' }} />
                <button onClick={() => setActiveSection('qr')}
                  style={{
                    display:'flex', alignItems:'center', gap:9,
                    padding:'9px 10px', borderRadius:7, border:'none',
                    background: activeIsQR ? 'rgba(38,93,166,0.08)' : 'transparent',
                    cursor:'pointer', fontSize:12,
                    fontWeight: activeIsQR ? 700 : 500,
                    color: activeIsQR ? 'var(--accent)' : 'var(--text-2)',
                    textAlign:'left', fontFamily:'inherit',
                  }}
                  onMouseEnter={e => !activeIsQR && (e.currentTarget.style.background = 'rgba(0,0,0,0.04)')}
                  onMouseLeave={e => !activeIsQR && (e.currentTarget.style.background = 'transparent')}>
                  <QrCode size={14} style={{ flexShrink:0 }} />
                  앱 설치
                </button>
              </nav>
            </aside>

            {/* 우측 컨텐츠 */}
            <section style={{ flex:1, display:'flex', flexDirection:'column', minWidth:0 }}>
              {/* 섹션 헤더 (고정) */}
              <header style={{ padding:'14px 18px 12px', borderBottom:'.5px solid var(--border)',
                flexShrink:0, background:'var(--bg-surface, #fff)' }}>
                <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                  <ActiveIcon size={16} style={{ color:'var(--accent)' }} />
                  <h3 style={{ margin:0, fontSize:14, fontWeight:700, color:'var(--text-1)' }}>{activeTitle}</h3>
                </div>
              </header>

              {/* 본문 (스크롤) */}
              <div style={{ flex:1, overflowY:'auto', padding:'0 6px' }}>
                {activeIsQR
                  ? <QRSection />
                  : activeData ? <SectionBody section={activeData} /> : null}
              </div>

              {/* 고정 푸터 */}
              <div style={{ padding:'9px 18px', borderTop:'.5px solid var(--border)', flexShrink:0,
                display:'flex', justifyContent:'space-between', alignItems:'center',
                background:'var(--search-bg, #fafbfc)' }}>
                <span style={{ fontSize:10.5, color:'var(--text-4)' }}>엣셋톡(assetTalk) v{APP_VERSION_FULL} · © 2026</span>
                <span style={{ fontSize:10.5, color:'var(--text-4)' }}>한국펀드서비스(주)</span>
              </div>
            </section>
          </div>
        )}
      </div>
  )
}
