// 경로: client/capacitor.config.ts
import type { CapacitorConfig } from '@capacitor/cli'

// ── 라이브 리로드 모드 ────────────────────────────────────────
//   CAP_LIVE=1 npx cap run ios   → Mac 의 Vite dev server 에 연결
//   (CAP_LIVE_HOST 환경변수로 IP 지정 가능, 기본 localhost)
const isLive = process.env.CAP_LIVE === '1'
const liveHost = process.env.CAP_LIVE_HOST || 'localhost'

const config: CapacitorConfig = {
  appId:   'com.kfs.assettalk',
  appName: 'assetTalk',
  webDir:  'dist',

  // ── 서버 설정 ──────────────────────────────────────────────
  // 배포 빌드: server 미설정 (dist/ 번들 사용 = 정상 모드)
  // 라이브 리로드: CAP_LIVE=1 npm run cap:run:ios 로 활성
  ...(isLive ? {
    server: {
      url:       `http://${liveHost}:5173`,
      cleartext: true,
    },
  } : {}),

  plugins: {
    // ── 스플래시 스크린 ───────────────────────────────────────
    SplashScreen: {
      launchShowDuration:        2000,
      launchAutoHide:            true,
      backgroundColor:           '#152d4a',
      androidSplashResourceName: 'splash',
      androidScaleType:          'CENTER_CROP',
      showSpinner:               false,
      // [수정] splashFullScreen / splashImmersive 가 채팅 화면까지
      //   하단 네비게이션 바를 disable 시키는 부작용 발생.
      //   스플래시는 일반 모드로 표시 → 종료 후 자동으로 시스템 UI 복원
      splashFullScreen:          false,
      splashImmersive:           false,
      // [iOS] iOS 는 Splash.storyboard 기반 — 배경색은 Storyboard 에서
      //   직접 편집해야 함 (cap add ios 후 ios/App/App/Base.lproj/Splash.storyboard)
      iosSpinnerStyle:           'small',
      spinnerColor:              '#ffffff',
    },

    // ── 상태바 ────────────────────────────────────────────────
    StatusBar: {
      style:           'DARK',          // 흰색 아이콘 (iOS·Android 공통)
      backgroundColor: '#152d4a',       // ★ Android 만 적용 — iOS 는 Info.plist 의 UIStatusBarStyle 로 처리
      overlaysWebView: false,
    },

    // ── 푸시 알림 ─────────────────────────────────────────────
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
      // [iOS 추가 작업]
      //   1. Apple Developer 콘솔 → Keys → APNs Authentication Key (.p8) 발급
      //   2. Xcode → Signing & Capabilities → + Capability → Push Notifications
      //   3. Xcode → + Capability → Background Modes → Remote notifications 체크
    },

    // ── 카메라 (프로필 이미지 등) ─────────────────────────────
    // Android: AndroidManifest.xml 에 CAMERA 권한 자동 추가됨 (cap sync 시)
    // iOS: Info.plist 의 NSCameraUsageDescription 필수 — ios/Info.plist.template 참조

    // ── 키보드 (한글 IME 안정성) ──────────────────────────────
    Keyboard: {
      resize:             'native',     // WebView 가 키보드 영역만큼 자동 리사이즈
      resizeOnFullScreen: true,
    },
  },

  // ── Android 전용 설정 ─────────────────────────────────────
  android: {
    // 릴리즈 서명 (release-key.jks 는 android/ 루트에 위치)
    buildOptions: {
      keystorePath:       '../release-key.jks',
      keystoreAlias:      'assettalk',
      // keystorePassword / keystoreAliasPassword 는
      // 빌드 시 환경변수 KEYSTORE_PASS / ALIAS_PASS 로 주입
    },
    // 최소 SDK: Android 7.0 (API 24) — WebSocket 안정 지원
    // targetSdk / compileSdk 는 android/variables.gradle 에서 관리
    allowMixedContent:   false,  // HTTP 혼용 차단 (HTTPS only)

    // [수정 2026-04-26] captureInput: true 가 한글 IME 와 충돌하여
    //   마지막 글자 중복 입력("안" → "안안녕") 발생.
    //   이 옵션은 하드웨어 키보드용이며 소프트 IME 에는 false 가 정답.
    captureInput:        false,

    // 디버그 빌드에서 chrome://inspect 로 WebView 디버깅 가능
    //   - debug 빌드: true (개발 편의)
    //   - release 빌드: false (보안)
    //   현재는 디버그 중이므로 true 로 변경
    //   배포 직전 release 빌드 만들 때 다시 false 로 변경 필요
    webContentsDebuggingEnabled: true,
  },

  // ── iOS 전용 설정 ─────────────────────────────────────────
  // [신규 2026-04-28] iOS 빌드 환경 추가 — npx cap add ios 실행 전 설정 완료
  ios: {
    // WKWebView 콘텐츠 인셋 — 노치·Dynamic Island·홈 인디케이터 회피
    //   'always'         = 항상 안전영역 회피 (네이비 헤더가 노치 아래로 안 들어감) ★ 권장
    //   'automatic'      = 시스템 자동 결정
    //   'scrollableAxes' = 스크롤 축에만 적용
    //   'never'          = 안전영역 무시 (전체 화면, CSS 에서 env(safe-area-inset-*) 직접 처리)
    contentInset: 'always',

    // 페이지 로드 전 흰 깜빡임 방지 — 스플래시 배경과 동일한 네이비
    backgroundColor: '#152d4a',

    // App-Bound Domains — 외부 도메인 차단 여부 (iOS 14+)
    //   false: 모든 도메인 허용 (기본)
    //   true: Info.plist 의 WKAppBoundDomains 에 명시된 도메인만 (보안 강화)
    limitsNavigationsToAppBoundDomains: false,

    // WebView 미리보기 (긴 누름 시 링크 프리뷰) — 채팅앱은 비활성 권장
    allowsLinkPreview: false,

    // ★ iOS 는 Safari 개발자 메뉴로 디버깅 — 별도 옵션 불필요
    //   (debug 빌드에서 자동 활성, release 빌드에서 자동 비활성)
    //   Mac Safari → 개발자 메뉴 → 시뮬레이터/iPhone → assetTalk
  },
}

export default config