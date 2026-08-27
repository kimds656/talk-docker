#!/bin/bash
# ============================================================
# assetTalk iOS 빌드 스크립트  (Mac 전용)
# 사용법:
#   ./build-ios.sh                  # 시뮬레이터 빌드 + 실행
#   ./build-ios.sh device           # 연결된 iPhone 에 빌드 + 설치
#   ./build-ios.sh archive          # Release Archive 생성 (.xcarchive)
#   ./build-ios.sh ipa              # Archive → IPA 추출 (TestFlight 업로드 가능)
#   ./build-ios.sh testflight       # IPA 추출 + TestFlight 자동 업로드
#   ./build-ios.sh live             # Vite dev server 연결 (라이브 리로드)
#   ./build-ios.sh clean            # 캐시/빌드 산출물 정리
#
#   환경변수 CLEAN=1 추가 시 빌드 전 캐시 자동 정리:
#     CLEAN=1 ./build-ios.sh device
#
# 환경변수 (archive/ipa/testflight 빌드 시):
#   TEAM_ID                Apple Developer Team ID (필수)
#   PROVISIONING_NAME      프로비저닝 프로파일 이름 (선택, 자동서명이면 불필요)
#   APP_VERSION            CFBundleShortVersionString (기본 1.0.0)
#   BUILD_NUMBER           CFBundleVersion (미설정 시 yymmddHH 자동)
#
# 환경변수 (testflight 업로드 시 추가):
#   ASC_API_KEY_ID         App Store Connect API Key ID
#   ASC_API_ISSUER_ID      Issuer ID
#   ASC_API_KEY_PATH       AuthKey_xxx.p8 파일 경로
#
# 환경변수 (live 빌드 시):
#   CAP_LIVE_HOST          Vite dev server IP (기본 localhost)
# ============================================================

set -e

# macOS 확인
if [[ "$(uname)" != "Darwin" ]]; then
  echo "❌ iOS 빌드는 macOS 에서만 가능합니다. 현재 OS: $(uname)"
  exit 1
fi

BUILD_TYPE="${1:-simulator}"
CLIENT_DIR="$(cd "$(dirname "$0")" && pwd)"
IOS_DIR="$CLIENT_DIR/ios/App"
WORKSPACE="$IOS_DIR/App.xcworkspace"
SCHEME="App"

APP_VERSION="${APP_VERSION:-1.0.0}"
BUILD_NUMBER="${BUILD_NUMBER:-$(date +%y%m%d%H)}"

# ── 캐시 정리 ─────────────────────────────────────────────────
clean_caches() {
  echo "🧹 캐시/빌드 산출물 정리..."
  cd "$CLIENT_DIR"

  [ -d "dist" ]                      && rm -rf dist                      && echo "   ✅ dist/"
  [ -d "node_modules/.vite" ]        && rm -rf node_modules/.vite        && echo "   ✅ node_modules/.vite/"
  [ -d "$IOS_DIR/App/public" ]       && rm -rf "$IOS_DIR/App/public"     && echo "   ✅ ios/App/App/public/"
  [ -d "$IOS_DIR/build" ]            && rm -rf "$IOS_DIR/build"          && echo "   ✅ ios/App/build/"
  [ -d "$IOS_DIR/DerivedData" ]      && rm -rf "$IOS_DIR/DerivedData"    && echo "   ✅ ios/App/DerivedData/"
  [ -d "$HOME/Library/Developer/Xcode/DerivedData" ] && \
    find "$HOME/Library/Developer/Xcode/DerivedData" -maxdepth 1 -type d -name "App-*" \
      -exec rm -rf {} \; 2>/dev/null && echo "   ✅ ~/Library/Developer/Xcode/DerivedData/App-*"

  # Pod 캐시 (선택적, 시간 오래 걸림)
  if [ "$DEEP_CLEAN" = "1" ]; then
    [ -d "$IOS_DIR/Pods" ]           && rm -rf "$IOS_DIR/Pods"           && echo "   ✅ ios/App/Pods/"
    [ -f "$IOS_DIR/Podfile.lock" ]   && rm -f  "$IOS_DIR/Podfile.lock"   && echo "   ✅ ios/App/Podfile.lock"
  fi
  echo ""
}

# clean 단독 실행
if [ "$BUILD_TYPE" = "clean" ]; then
  clean_caches
  exit 0
fi
[ "$CLEAN" = "1" ] && clean_caches

# ── ios/ 폴더 존재 확인 ───────────────────────────────────────
if [ ! -d "$IOS_DIR" ]; then
  echo "❌ ios/App 폴더 없음 — 먼저 ios-setup.sh 실행하세요"
  exit 1
fi

# ── 웹 번들 빌드 + Capacitor 동기화 ───────────────────────────
build_web_and_sync() {
  echo "📦 웹 번들 빌드 (npm run build:app)"
  cd "$CLIENT_DIR"
  npm run build:app

  echo "🔄 Capacitor 동기화 (cap sync ios)"
  npx cap sync ios

  # CFBundleVersion 동적 갱신 — Archive 시 매번 다른 빌드번호
  if [[ "$BUILD_TYPE" == "archive" || "$BUILD_TYPE" == "ipa" || "$BUILD_TYPE" == "testflight" ]]; then
    PLIST="$IOS_DIR/App/Info.plist"
    /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION" "$PLIST"
    /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$PLIST"
    echo "   📝 Info.plist 버전 갱신: $APP_VERSION ($BUILD_NUMBER)"
  fi
}

case "$BUILD_TYPE" in

  # ── 시뮬레이터 빌드 ───────────────────────────────────────
  simulator)
    echo ""
    echo "=========================================="
    echo " 📱 시뮬레이터 빌드"
    echo "=========================================="
    echo ""
    build_web_and_sync
    npx cap run ios
    ;;

  # ── 실기기 빌드 + 설치 ────────────────────────────────────
  device)
    echo ""
    echo "=========================================="
    echo " 📱 실기기 빌드 + 설치"
    echo "=========================================="
    echo ""
    [ -z "$TEAM_ID" ] && echo "⚠ TEAM_ID 환경변수 권장 (자동 서명 시 생략 가능)"
    build_web_and_sync
    npx cap run ios --target=device
    ;;

  # ── 라이브 리로드 (Vite dev server 연결) ──────────────────
  live)
    echo ""
    echo "=========================================="
    echo " 🔥 라이브 리로드 모드"
    echo "=========================================="
    LIVE_HOST="${CAP_LIVE_HOST:-localhost}"
    echo "   Vite dev server: http://$LIVE_HOST:5173"
    echo "   ※ 다른 터미널에서 'npm run dev' 실행 필요"
    echo ""
    cd "$CLIENT_DIR"
    CAP_LIVE=1 CAP_LIVE_HOST="$LIVE_HOST" npx cap sync ios
    npx cap run ios
    ;;

  # ── Release Archive ───────────────────────────────────────
  archive)
    echo ""
    echo "=========================================="
    echo " 📦 Release Archive 생성"
    echo "=========================================="
    echo "   Version: $APP_VERSION"
    echo "   Build:   $BUILD_NUMBER"
    echo ""
    [ -z "$TEAM_ID" ] && { echo "❌ TEAM_ID 환경변수 필수"; exit 1; }

    build_web_and_sync

    cd "$IOS_DIR"
    ARCHIVE_PATH="build/App-$APP_VERSION-$BUILD_NUMBER.xcarchive"
    xcodebuild \
      -workspace App.xcworkspace \
      -scheme "$SCHEME" \
      -configuration Release \
      -archivePath "$ARCHIVE_PATH" \
      -destination "generic/platform=iOS" \
      DEVELOPMENT_TEAM="$TEAM_ID" \
      MARKETING_VERSION="$APP_VERSION" \
      CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \
      archive
    echo ""
    echo "✅ Archive 생성: $IOS_DIR/$ARCHIVE_PATH"
    ;;

  # ── IPA 추출 (Archive 가 이미 있어야 함) ──────────────────
  ipa)
    echo ""
    echo "=========================================="
    echo " 📦 IPA 추출"
    echo "=========================================="
    [ -z "$TEAM_ID" ] && { echo "❌ TEAM_ID 환경변수 필수"; exit 1; }

    cd "$IOS_DIR"
    LATEST_ARCHIVE=$(ls -td build/*.xcarchive 2>/dev/null | head -1)
    [ -z "$LATEST_ARCHIVE" ] && { echo "❌ Archive 없음 — './build-ios.sh archive' 먼저"; exit 1; }
    echo "   사용 Archive: $LATEST_ARCHIVE"

    EXPORT_DIR="build/ipa-$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$EXPORT_DIR"

    cat > "$EXPORT_DIR/exportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store</string>
  <key>teamID</key><string>$TEAM_ID</string>
  <key>uploadSymbols</key><true/>
  <key>uploadBitcode</key><false/>
  <key>compileBitcode</key><false/>
  <key>signingStyle</key><string>automatic</string>
</dict>
</plist>
EOF

    xcodebuild -exportArchive \
      -archivePath "$LATEST_ARCHIVE" \
      -exportPath "$EXPORT_DIR" \
      -exportOptionsPlist "$EXPORT_DIR/exportOptions.plist"

    IPA_FILE=$(ls "$EXPORT_DIR"/*.ipa 2>/dev/null | head -1)
    echo ""
    echo "✅ IPA 추출 완료: $IOS_DIR/$IPA_FILE"
    ;;

  # ── TestFlight 자동 업로드 ────────────────────────────────
  testflight)
    echo ""
    echo "=========================================="
    echo " 🚀 TestFlight 업로드"
    echo "=========================================="
    [ -z "$ASC_API_KEY_ID" ]    && { echo "❌ ASC_API_KEY_ID 필요";    exit 1; }
    [ -z "$ASC_API_ISSUER_ID" ] && { echo "❌ ASC_API_ISSUER_ID 필요"; exit 1; }
    [ -z "$ASC_API_KEY_PATH" ]  && { echo "❌ ASC_API_KEY_PATH 필요";  exit 1; }
    [ ! -f "$ASC_API_KEY_PATH" ]&& { echo "❌ AuthKey 파일 없음: $ASC_API_KEY_PATH"; exit 1; }

    "$0" archive
    "$0" ipa

    cd "$IOS_DIR"
    LATEST_IPA=$(ls -td build/ipa-*/*.ipa 2>/dev/null | head -1)
    [ -z "$LATEST_IPA" ] && { echo "❌ IPA 없음"; exit 1; }

    # AuthKey 를 ~/.appstoreconnect 경로에 복사 (xcrun 요구사항)
    mkdir -p ~/.appstoreconnect/private_keys
    cp "$ASC_API_KEY_PATH" ~/.appstoreconnect/private_keys/

    echo "   업로드 중: $LATEST_IPA"
    xcrun altool --upload-app -f "$LATEST_IPA" -t ios \
      --apiKey "$ASC_API_KEY_ID" \
      --apiIssuer "$ASC_API_ISSUER_ID"

    echo ""
    echo "✅ TestFlight 업로드 완료 — App Store Connect 에서 처리 진행 (5~15분)"
    ;;

  *)
    echo "사용법: $0 [simulator|device|live|archive|ipa|testflight|clean]"
    exit 1
    ;;
esac