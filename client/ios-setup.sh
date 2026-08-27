#!/bin/bash
# 경로: client/ios-setup.sh
# 역할: Mac 에서 1회 실행 — iOS 프로젝트 스캐폴딩 + 권한 plist 적용 + 아이콘 배치
#
# 사용법:
#   chmod +x ios-setup.sh
#   ./ios-setup.sh                   # 전체 셋업 (cap add ios → Info.plist → 아이콘)
#   ./ios-setup.sh resync            # 이미 셋업된 후 재동기화만
#   ./ios-setup.sh icons             # 아이콘만 다시 복사
#
# 사전 요구사항 (Mac):
#   - Xcode 15+ 설치 + 1회 실행 (라이선스 동의)
#   - xcode-select --install
#   - sudo gem install cocoapods
#   - node 20+, npm
# ========================================================================

set -e

CLIENT_DIR="$(cd "$(dirname "$0")" && pwd)"
IOS_DIR="$CLIENT_DIR/ios"
IOS_APP_DIR="$IOS_DIR/App"
PLIST_TEMPLATE="$IOS_DIR/Info.plist.template"
ICON_SOURCE="$IOS_DIR/AppIcon.appiconset"

GREEN='\033[0;32m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
NC='\033[0m'

echo_step()  { echo -e "${GREEN}▶${NC} $1"; }
echo_warn()  { echo -e "${YELLOW}⚠${NC} $1"; }
echo_error() { echo -e "${RED}✗${NC} $1"; exit 1; }

MODE="${1:-full}"

# ── 사전 검증 ──────────────────────────────────────────────────
check_macos() {
  if [[ "$(uname)" != "Darwin" ]]; then
    echo_error "이 스크립트는 macOS 전용입니다. 현재 OS: $(uname)"
  fi
}

check_tools() {
  command -v node      >/dev/null 2>&1 || echo_error "node 미설치 (brew install node)"
  command -v npx       >/dev/null 2>&1 || echo_error "npx 미설치"
  command -v xcodebuild >/dev/null 2>&1 || echo_error "Xcode 미설치 (Mac App Store)"
  command -v pod       >/dev/null 2>&1 || echo_error "CocoaPods 미설치 (sudo gem install cocoapods)"
  echo_step "도구 확인 OK — node $(node --version), $(pod --version), $(xcodebuild -version | head -1)"
}

# ── (1) cap add ios ───────────────────────────────────────────
scaffold_ios() {
  if [[ -d "$IOS_APP_DIR" ]] && [[ -f "$IOS_APP_DIR/App.xcworkspace/contents.xcworkspacedata" ]]; then
    echo_warn "ios/App 이미 존재 — 스캐폴딩 스킵"
    return
  fi

  echo_step "웹 번들 빌드 (npm run build:app)"
  cd "$CLIENT_DIR"
  if [[ ! -d node_modules ]]; then npm install; fi
  npm run build:app

  echo_step "iOS 프로젝트 스캐폴딩 (npx cap add ios)"
  npx cap add ios
}

# ── (2) Info.plist 적용 ────────────────────────────────────────
apply_plist() {
  if [[ ! -f "$PLIST_TEMPLATE" ]]; then
    echo_warn "Info.plist.template 없음 — 스킵"
    return
  fi
  if [[ ! -d "$IOS_APP_DIR/App" ]]; then
    echo_warn "ios/App/App 없음 — cap add ios 먼저 실행되어야 함"
    return
  fi

  echo_step "Info.plist 적용 (사내망 ATS · 권한 4개 · 백그라운드 모드)"
  cp "$IOS_APP_DIR/App/Info.plist" "$IOS_APP_DIR/App/Info.plist.bak.$(date +%Y%m%d-%H%M%S)" 2>/dev/null || true
  cp "$PLIST_TEMPLATE" "$IOS_APP_DIR/App/Info.plist"
  echo "    → $IOS_APP_DIR/App/Info.plist 갱신됨"
}

# ── (3) AppIcon 배치 ──────────────────────────────────────────
apply_icons() {
  if [[ ! -d "$ICON_SOURCE" ]]; then
    echo_warn "ios/AppIcon.appiconset 없음 — 스킵"
    return
  fi
  if [[ ! -d "$IOS_APP_DIR/App/Assets.xcassets" ]]; then
    echo_warn "ios/App/App/Assets.xcassets 없음 — cap add ios 먼저"
    return
  fi

  echo_step "AppIcon 배치"
  TARGET="$IOS_APP_DIR/App/Assets.xcassets/AppIcon.appiconset"
  rm -rf "$TARGET"
  cp -R "$ICON_SOURCE" "$TARGET"
  echo "    → $TARGET 갱신됨"
}

# ── (4) Pod 동기화 ────────────────────────────────────────────
sync_pods() {
  echo_step "Capacitor sync + Pod install"
  cd "$CLIENT_DIR"
  npx cap sync ios
}

# ── (5) 다음 단계 안내 ────────────────────────────────────────
print_next_steps() {
  echo ""
  echo "============================================================"
  echo -e "${GREEN}✓ iOS 셋업 완료${NC}"
  echo "============================================================"
  echo ""
  echo "다음 단계 (Xcode 에서 1회 작업):"
  echo ""
  echo "  1. workspace 열기:"
  echo "     npm run cap:ios"
  echo ""
  echo "  2. Xcode 좌측 트리에서 'App' 프로젝트 선택"
  echo "     → Signing & Capabilities 탭"
  echo "     → Team 드롭다운에서 본인 Apple ID 선택"
  echo "     → Bundle Identifier: com.kfs.assettalk 확인"
  echo ""
  echo "  3. Capability 추가 (+ Capability 버튼):"
  echo "     - Push Notifications"
  echo "     - Background Modes (Remote notifications + VoIP 체크)"
  echo ""
  echo "  4. 시뮬레이터 빌드:"
  echo "     npm run cap:run:ios"
  echo ""
  echo "  5. 라이브 리로드 모드 (Vite dev server 연결):"
  echo "     CAP_LIVE=1 CAP_LIVE_HOST=192.168.0.10 npm run cap:run:ios:live"
  echo ""
  echo "============================================================"
}

# ── 메인 ──────────────────────────────────────────────────────
case "$MODE" in
  full)
    check_macos
    check_tools
    scaffold_ios
    apply_plist
    apply_icons
    sync_pods
    print_next_steps
    ;;
  resync)
    check_macos
    apply_plist
    apply_icons
    sync_pods
    echo_step "재동기화 완료"
    ;;
  icons)
    check_macos
    apply_icons
    echo_step "아이콘 갱신 완료"
    ;;
  plist)
    check_macos
    apply_plist
    echo_step "Info.plist 갱신 완료"
    ;;
  *)
    echo "사용법: $0 [full|resync|icons|plist]"
    exit 1
    ;;
esac