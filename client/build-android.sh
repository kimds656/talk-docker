#!/bin/bash
# ============================================================
# assetTalk Android 빌드 스크립트
# 사용법:
#   ./build-android.sh               # debug APK
#   ./build-android.sh release       # release APK (서명 필요)
#   ./build-android.sh aab           # release AAB (Play Store)
#   ./build-android.sh device        # 연결된 기기에 debug 설치
#
# 환경변수 (release/aab 빌드 시):
#   KEYSTORE_PASS    keystore 비밀번호 (필수)
#   ALIAS_PASS       alias 비밀번호 (필수)
#   VERSION_CODE     versionCode (미설정 시 yymmddHH 자동 생성)
#   VERSION_NAME     versionName (미설정 시 1.0.0)
# ============================================================

set -e

BUILD_TYPE="${1:-debug}"
CLIENT_DIR="$(cd "$(dirname "$0")" && pwd)"
ANDROID_DIR="$CLIENT_DIR/android"

# versionCode/Name 자동 생성
#   yymmddHH 형식 — Play Store 한계(2,100,000,000) 안에서 25년+ 사용 가능
VERSION_CODE="${VERSION_CODE:-$(date +%y%m%d%H)}"
VERSION_NAME="${VERSION_NAME:-1.0.0}"

echo ""
echo "=========================================="
echo " assetTalk Android Build"
echo " 모드:        $BUILD_TYPE"
echo " versionCode: $VERSION_CODE"
echo " versionName: $VERSION_NAME"
echo " 경로:        $CLIENT_DIR"
echo "=========================================="
echo ""

# ── 0. 사전 확인 ──────────────────────────────────────────────
command -v node   >/dev/null 2>&1 || { echo "❌ Node.js 미설치"; exit 1; }
command -v npx    >/dev/null 2>&1 || { echo "❌ npx 미설치"; exit 1; }
command -v java   >/dev/null 2>&1 || { echo "❌ Java 미설치 (JDK 17 권장)"; exit 1; }

# JDK 17 확인 (경고만, 차단하지는 않음)
JAVA_VERSION=$(java -version 2>&1 | head -1 | awk -F'"' '{print $2}' | awk -F'.' '{print $1}')
if [ "$JAVA_VERSION" != "17" ] && [ "$JAVA_VERSION" != "1" ]; then
  echo "⚠️  현재 JDK $JAVA_VERSION — 17 권장 (계속 진행)"
fi

if [ ! -d "$ANDROID_DIR" ]; then
  echo "❌ android/ 폴더가 없습니다."
  echo "   먼저 init-android.sh 를 실행해 초기화하세요."
  exit 1
fi

# ── 1. Vite 웹 번들 빌드 ─────────────────────────────────────
echo "🔨 [1/4] Vite 웹 번들 빌드 (CAPACITOR=1)..."
cd "$CLIENT_DIR"
CAPACITOR=1 npm run build
[ -d "$CLIENT_DIR/dist" ] || { echo "❌ dist/ 빌드 실패"; exit 1; }
echo "✅ dist/ 빌드 완료"

# ── 2. Capacitor 동기화 ──────────────────────────────────────
echo ""
echo "🔄 [2/4] cap sync android..."
npx cap sync android
echo "✅ cap sync 완료"

# ── 3. Android Gradle 빌드 ───────────────────────────────────
cd "$ANDROID_DIR"
GRADLE_VERSION_ARGS="-PversionCode=$VERSION_CODE -PversionName=$VERSION_NAME"

case "$BUILD_TYPE" in
  release)
    echo ""
    echo "📱 [3/4] Release APK 빌드..."
    [ -f "$CLIENT_DIR/release-key.jks" ] || {
      echo "❌ release-key.jks 미존재 — keygen-android.sh 먼저 실행"
      exit 1
    }
    if [ -z "$KEYSTORE_PASS" ] || [ -z "$ALIAS_PASS" ]; then
      echo "⚠️  환경변수 KEYSTORE_PASS / ALIAS_PASS 미설정"
      read -s -p "   Keystore 비밀번호 입력: " KEYSTORE_PASS; echo ""
      read -s -p "   Alias 비밀번호 입력:    " ALIAS_PASS;    echo ""
    fi
    ./gradlew assembleRelease \
      $GRADLE_VERSION_ARGS \
      -Pandroid.injected.signing.store.file="$CLIENT_DIR/release-key.jks" \
      -Pandroid.injected.signing.store.password="$KEYSTORE_PASS" \
      -Pandroid.injected.signing.key.alias=assettalk \
      -Pandroid.injected.signing.key.password="$ALIAS_PASS"
    APK_PATH="$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk"
    echo "✅ Release APK: $APK_PATH"
    [ -f "$APK_PATH" ] && du -h "$APK_PATH"
    ;;

  aab)
    echo ""
    echo "📦 [3/4] Release AAB 빌드 (Play Store)..."
    [ -f "$CLIENT_DIR/release-key.jks" ] || {
      echo "❌ release-key.jks 미존재"
      exit 1
    }
    if [ -z "$KEYSTORE_PASS" ] || [ -z "$ALIAS_PASS" ]; then
      read -s -p "   Keystore 비밀번호 입력: " KEYSTORE_PASS; echo ""
      read -s -p "   Alias 비밀번호 입력:    " ALIAS_PASS;    echo ""
    fi
    ./gradlew bundleRelease \
      $GRADLE_VERSION_ARGS \
      -Pandroid.injected.signing.store.file="$CLIENT_DIR/release-key.jks" \
      -Pandroid.injected.signing.store.password="$KEYSTORE_PASS" \
      -Pandroid.injected.signing.key.alias=assettalk \
      -Pandroid.injected.signing.key.password="$ALIAS_PASS"
    AAB_PATH="$ANDROID_DIR/app/build/outputs/bundle/release/app-release.aab"
    echo "✅ Release AAB: $AAB_PATH"
    [ -f "$AAB_PATH" ] && du -h "$AAB_PATH"
    ;;

  device)
    echo ""
    echo "📱 [3/4] Debug APK 빌드 후 기기 설치..."
    ./gradlew assembleDebug $GRADLE_VERSION_ARGS
    APK_PATH="$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
    if command -v adb >/dev/null 2>&1; then
      DEVICES=$(adb devices | grep -c "device$" || true)
      if [ "$DEVICES" -eq 0 ]; then
        echo "⚠️  연결된 기기 없음 — APK 위치만 표시"
        echo "    $APK_PATH"
      else
        echo "📲 [4/4] ADB 설치 중..."
        adb install -r "$APK_PATH"
        echo "✅ 기기 설치 완료"
      fi
    else
      echo "⚠️  adb 미설치 — APK: $APK_PATH"
    fi
    ;;

  debug|*)
    echo ""
    echo "🐛 [3/4] Debug APK 빌드..."
    ./gradlew assembleDebug $GRADLE_VERSION_ARGS
    APK_PATH="$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
    echo "✅ Debug APK: $APK_PATH"
    [ -f "$APK_PATH" ] && du -h "$APK_PATH"
    ;;
esac

echo ""
echo "=========================================="
echo " ✅ 빌드 완료!"
echo "    versionCode: $VERSION_CODE"
echo "    versionName: $VERSION_NAME"
echo "=========================================="
echo ""
