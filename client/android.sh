#!/bin/bash
# ============================================================
# assetTalk Android 통합 관리 스크립트
# ============================================================
# 안드로이드 개발 환경의 모든 작업을 하나의 명령으로 통합
#   - 환경 초기화 (init)
#   - 빌드 (debug / release / aab / device)
#   - 캐시 정리 (clean)
#   - 키스토어 생성 (keygen)
#   - 아이콘/스플래시 생성 (assets)
#   - 폰 로그 보기 (logcat)
#   - APK 정보 (info)
#   - 환경 진단 (doctor)
# ============================================================

set -e

# ── 색상 코드 ────────────────────────────────────────────────
if [ -t 1 ]; then
  C_RESET='\033[0m'
  C_BOLD='\033[1m'
  C_RED='\033[0;31m'
  C_GREEN='\033[0;32m'
  C_YELLOW='\033[0;33m'
  C_BLUE='\033[0;34m'
  C_CYAN='\033[0;36m'
else
  C_RESET= C_BOLD= C_RED= C_GREEN= C_YELLOW= C_BLUE= C_CYAN=
fi

# ── 경로 설정 ────────────────────────────────────────────────
SCRIPT_NAME="$(basename "$0")"
CLIENT_DIR="$(cd "$(dirname "$0")" && pwd)"
ANDROID_DIR="$CLIENT_DIR/android"

# ── 헬퍼 함수 ────────────────────────────────────────────────
log_info()    { printf '%b\n' "${C_CYAN}ℹ️  $*${C_RESET}"; }
log_ok()      { printf '%b\n' "${C_GREEN}✅ $*${C_RESET}"; }
log_warn()    { printf '%b\n' "${C_YELLOW}⚠️  $*${C_RESET}"; }
log_err()     { printf '%b\n' "${C_RED}❌ $*${C_RESET}" >&2; }
log_step()    { printf '\n%b\n\n' "${C_BOLD}${C_BLUE}▶ $*${C_RESET}"; }
log_section() {
  echo ""
  printf '%b\n' "${C_BOLD}=========================================="
  printf '%b\n' " $*"
  printf '%b\n' "==========================================${C_RESET}"
  echo ""
}

require_client_dir() {
  if [ ! -f "$CLIENT_DIR/package.json" ]; then
    log_err "client/ 디렉토리에서 실행해주세요"
    log_err "현재 위치: $CLIENT_DIR"
    exit 1
  fi
}

require_android_dir() {
  if [ ! -d "$ANDROID_DIR" ]; then
    log_err "android/ 폴더가 없습니다. 먼저 '$SCRIPT_NAME init' 실행"
    exit 1
  fi
}

# ============================================================
# show_help — 사용법 출력
# ============================================================
show_help() {
  # heredoc 안의 \033 escape 시퀀스는 그대로 텍스트가 되어버리므로
  # printf 의 %b 포맷으로 escape 를 해석시킴
  printf '%b' "${C_BOLD}assetTalk Android 통합 관리 스크립트${C_RESET}

${C_BOLD}사용법:${C_RESET}
  ${C_GREEN}$SCRIPT_NAME${C_RESET} ${C_CYAN}<command>${C_RESET} [옵션]

${C_BOLD}명령어:${C_RESET}

  ${C_GREEN}빌드${C_RESET}
    ${C_CYAN}debug${C_RESET}              디버그 APK 빌드 (기본값)
    ${C_CYAN}device${C_RESET}             디버그 APK 빌드 + 연결된 폰에 자동 설치
    ${C_CYAN}release${C_RESET}            릴리즈 APK 빌드 (서명 필요)
    ${C_CYAN}aab${C_RESET}                Play Store 업로드용 AAB 빌드 (서명 필요)

  ${C_GREEN}환경 관리${C_RESET}
    ${C_CYAN}init${C_RESET}               안드로이드 환경 초기화 (cap add android + 하드닝)
    ${C_CYAN}clean${C_RESET}              빌드 캐시/산출물 정리
    ${C_CYAN}reset${C_RESET}              android/ 폴더 완전 삭제 후 재초기화 ⚠️
    ${C_CYAN}doctor${C_RESET}             개발 환경 진단 (Node/Java/SDK 확인)

  ${C_GREEN}리소스${C_RESET}
    ${C_CYAN}keygen${C_RESET}             릴리즈 서명 키스토어 생성
    ${C_CYAN}assets${C_RESET}             아이콘/스플래시 자동 생성 (assets/ → android/)

  ${C_GREEN}디버깅${C_RESET}
    ${C_CYAN}logcat${C_RESET}             폰 logcat 실시간 보기 (앱 로그만 필터)
    ${C_CYAN}info${C_RESET}               빌드된 APK 의 메타정보 출력
    ${C_CYAN}install${C_RESET}            가장 최근에 빌드된 debug APK 를 폰에 설치

  ${C_GREEN}기타${C_RESET}
    ${C_CYAN}help${C_RESET}, ${C_CYAN}--help${C_RESET}, ${C_CYAN}-h${C_RESET}   이 도움말 출력
    ${C_CYAN}version${C_RESET}            버전 정보

${C_BOLD}환경변수:${C_RESET}

  ${C_YELLOW}CLEAN${C_RESET}=1            빌드 전 캐시 자동 정리
  ${C_YELLOW}VERSION_CODE${C_RESET}       versionCode 지정 (미설정 시 yymmddHH 자동 생성)
  ${C_YELLOW}VERSION_NAME${C_RESET}       versionName 지정 (미설정 시 1.0.0)
  ${C_YELLOW}KEYSTORE_PASS${C_RESET}      keystore 비밀번호 (release/aab 빌드 시 필수)
  ${C_YELLOW}ALIAS_PASS${C_RESET}         alias 비밀번호 (release/aab 빌드 시 필수)

${C_BOLD}예시:${C_RESET}

  ${C_GREEN}# 빠른 디버그 빌드 (캐시 유지)${C_RESET}
  $SCRIPT_NAME debug

  ${C_GREEN}# 폰에 바로 설치 (자동으로 캐시 정리됨)${C_RESET}
  $SCRIPT_NAME device

  ${C_GREEN}# Play Store 업로드용 AAB 생성${C_RESET}
  KEYSTORE_PASS='xxx' ALIAS_PASS='yyy' $SCRIPT_NAME aab

  ${C_GREEN}# 명시적 캐시 정리 후 디버그 빌드${C_RESET}
  CLEAN=1 $SCRIPT_NAME debug

  ${C_GREEN}# 환경 처음 셋업 → 키 생성 → 아이콘 → 빌드${C_RESET}
  $SCRIPT_NAME init
  $SCRIPT_NAME keygen
  $SCRIPT_NAME assets
  $SCRIPT_NAME device

  ${C_GREEN}# 폰의 앱 로그 실시간 확인${C_RESET}
  $SCRIPT_NAME logcat

  ${C_GREEN}# APK 정보 확인 (versionCode, 권한 등)${C_RESET}
  $SCRIPT_NAME info

"
}

show_version() {
  echo "assetTalk Android Manager v1.0.0"
  echo "Project: $CLIENT_DIR"
}

# ============================================================
# cmd_doctor — 환경 진단
# ============================================================
cmd_doctor() {
  log_section "🩺 개발 환경 진단"
  local has_error=0

  # Node.js
  if command -v node >/dev/null 2>&1; then
    local nv=$(node --version)
    log_ok "Node.js: $nv"
  else
    log_err "Node.js 미설치 (v18+ 필요)"
    has_error=1
  fi

  # npm
  if command -v npm >/dev/null 2>&1; then
    log_ok "npm: $(npm --version)"
  else
    log_err "npm 미설치"
    has_error=1
  fi

  # Java
  if command -v java >/dev/null 2>&1; then
    local jv=$(java -version 2>&1 | head -1 | awk -F'"' '{print $2}')
    if echo "$jv" | grep -q "^17"; then
      log_ok "JDK: $jv (권장)"
    else
      log_warn "JDK: $jv (17 권장)"
    fi
  else
    log_err "Java 미설치 (JDK 17 필요)"
    has_error=1
  fi

  # Android SDK
  if [ -n "$ANDROID_HOME" ] && [ -d "$ANDROID_HOME" ]; then
    log_ok "ANDROID_HOME: $ANDROID_HOME"
    if [ -d "$ANDROID_HOME/platforms/android-34" ]; then
      log_ok "  Android SDK 34 설치됨"
    else
      log_err "  Android SDK 34 미설치"
      has_error=1
    fi
    if ls "$ANDROID_HOME/build-tools/" 2>/dev/null | grep -q "^34"; then
      log_ok "  build-tools 34.x 설치됨"
    else
      log_err "  build-tools 34.x 미설치"
      has_error=1
    fi
  else
    log_err "ANDROID_HOME 환경변수 미설정"
    has_error=1
  fi

  # adb
  if command -v adb >/dev/null 2>&1; then
    log_ok "adb: $(adb --version | head -1)"
    local devices=$(adb devices 2>/dev/null | grep -c "device$" || true)
    if [ "$devices" -gt 0 ]; then
      log_ok "  연결된 기기: ${devices}개"
    else
      log_warn "  연결된 기기 없음 (USB 디버깅 필요)"
    fi
  else
    log_warn "adb 미설치 (device 빌드 시 필요)"
  fi

  # 프로젝트 상태
  echo ""
  log_step "프로젝트 상태"
  [ -f "$CLIENT_DIR/package.json" ] && log_ok "package.json"  || { log_err "package.json 없음"; has_error=1; }
  [ -f "$CLIENT_DIR/capacitor.config.ts" ] && log_ok "capacitor.config.ts" || log_warn "capacitor.config.ts 없음"
  [ -f "$CLIENT_DIR/capacitor.config.json" ] && log_warn "capacitor.config.json 존재 (.ts 와 충돌!)"
  [ -d "$ANDROID_DIR" ] && log_ok "android/ 폴더" || log_warn "android/ 미초기화 (init 필요)"
  [ -f "$CLIENT_DIR/release-key.jks" ] && log_ok "release-key.jks" || log_warn "release-key.jks 없음 (release 빌드 시 keygen 필요)"
  [ -f "$ANDROID_DIR/app/google-services.json" ] && log_ok "google-services.json (푸시)" || log_warn "google-services.json 없음 (푸시 알림 비활성)"
  [ -d "$CLIENT_DIR/node_modules" ] && log_ok "node_modules" || log_warn "node_modules 없음 (npm install 필요)"

  echo ""
  if [ $has_error -eq 0 ]; then
    log_ok "환경 정상 — 빌드 가능합니다"
  else
    log_err "환경 문제 있음 — 위 항목을 먼저 해결하세요"
    return 1
  fi
}

# ============================================================
# cmd_clean — 캐시 정리
# ============================================================
cmd_clean() {
  log_section "🧹 캐시 정리"
  cd "$CLIENT_DIR"

  [ -d "dist" ]                && rm -rf dist                && log_ok "dist/"
  [ -d "node_modules/.vite" ]  && rm -rf node_modules/.vite  && log_ok "node_modules/.vite/"

  [ -d "$ANDROID_DIR/app/src/main/assets/public" ] && \
    rm -rf "$ANDROID_DIR/app/src/main/assets/public" && log_ok "android/app/src/main/assets/public/"

  [ -d "$ANDROID_DIR/app/build" ] && rm -rf "$ANDROID_DIR/app/build" && log_ok "android/app/build/"
  [ -d "$ANDROID_DIR/build" ]     && rm -rf "$ANDROID_DIR/build"     && log_ok "android/build/"
  [ -d "$ANDROID_DIR/capacitor-cordova-android-plugins/build" ] && \
    rm -rf "$ANDROID_DIR/capacitor-cordova-android-plugins/build" && log_ok "capacitor-cordova-android-plugins/build/"

  echo ""
  log_ok "정리 완료"
}

# ============================================================
# cmd_init — android/ 초기화
# ============================================================
cmd_init() {
  log_section "🚀 안드로이드 환경 초기화"

  if [ -d "$ANDROID_DIR" ] && [ -n "$(ls -A "$ANDROID_DIR" 2>/dev/null)" ]; then
    log_warn "android/ 폴더에 이미 내용이 있습니다"
    read -p "기존 폴더를 백업하고 새로 초기화하시겠습니까? (y/N) " yn
    case "$yn" in
      [Yy]*)
        local backup="$CLIENT_DIR/.android-backup-$(date +%Y%m%d-%H%M%S)"
        mv "$ANDROID_DIR" "$backup"
        log_ok "기존 android/ → $backup"
        ;;
      *) log_info "취소됨"; return 0 ;;
    esac
  fi

  log_step "[1/3] capacitor.config.json 정리"
  [ -f "$CLIENT_DIR/capacitor.config.json" ] && \
    rm "$CLIENT_DIR/capacitor.config.json" && log_ok ".json 제거 (.ts 만 사용)"

  log_step "[2/3] Vite 빌드 (cap add android 의 webDir 요구)"
  cd "$CLIENT_DIR"
  CAPACITOR=1 npm run build
  [ -d "$CLIENT_DIR/dist" ] || { log_err "dist/ 빌드 실패"; exit 1; }
  log_ok "dist/ 생성"

  log_step "[3/3] npx cap add android"
  npx cap add android
  log_ok "android/ 폴더 생성"

  log_section "✅ 초기화 완료"
  log_info "다음 단계:"
  echo "   1) $SCRIPT_NAME keygen     # 릴리즈 서명 키 생성"
  echo "   2) $SCRIPT_NAME assets     # 아이콘/스플래시 생성 (assets/ 폴더에 icon-only.png, splash.png 필요)"
  echo "   3) $SCRIPT_NAME device     # 폰에 디버그 APK 설치"
}

# ============================================================
# cmd_reset — 완전 재초기화 (위험)
# ============================================================
cmd_reset() {
  log_section "⚠️  android/ 완전 재초기화"
  log_warn "이 작업은 android/ 폴더를 완전히 삭제합니다"
  log_warn "변경사항(커스텀 native 코드 등)은 모두 사라집니다"
  echo ""
  read -p "정말 진행하시겠습니까? (yes 입력) " yn
  if [ "$yn" != "yes" ]; then
    log_info "취소됨"
    return 0
  fi

  if [ -d "$ANDROID_DIR" ]; then
    local backup="$CLIENT_DIR/.android-backup-$(date +%Y%m%d-%H%M%S)"
    mv "$ANDROID_DIR" "$backup"
    log_ok "기존 android/ → $backup"
  fi
  cmd_init
}

# ============================================================
# cmd_keygen — 릴리즈 키스토어 생성
# ============================================================
cmd_keygen() {
  log_section "🔑 릴리즈 서명 키스토어 생성"

  local keystore="$CLIENT_DIR/release-key.jks"
  if [ -f "$keystore" ]; then
    log_warn "release-key.jks 가 이미 존재합니다"
    read -p "덮어쓰시겠습니까? 기존 키 분실 시 Play Store 업데이트 불가! (yes 입력) " yn
    if [ "$yn" != "yes" ]; then
      log_info "취소됨"
      return 0
    fi
    mv "$keystore" "$keystore.backup-$(date +%Y%m%d-%H%M%S)"
    log_ok "기존 키 백업"
  fi

  log_info "키스토어 정보 입력:"
  keytool -genkey -v \
    -keystore "$keystore" \
    -alias assettalk \
    -keyalg RSA -keysize 2048 \
    -validity 9125

  log_ok "release-key.jks 생성됨"
  echo ""
  log_warn "⚠️  중요: 이 파일과 비밀번호를 안전한 곳에 백업하세요!"
  log_warn "   분실 시 Play Store 앱 업데이트가 영구적으로 불가능합니다"
  echo ""
  log_info "SHA-1 지문 (Firebase API 키 제한 시 등록):"
  keytool -list -v -keystore "$keystore" -alias assettalk 2>/dev/null | grep "SHA1:"
}

# ============================================================
# cmd_assets — 아이콘/스플래시 생성
# ============================================================
cmd_assets() {
  log_section "🎨 아이콘/스플래시 생성"
  cd "$CLIENT_DIR"

  if [ ! -d "assets" ]; then
    log_err "assets/ 폴더가 없습니다"
    log_info "다음 파일을 준비하세요:"
    echo "   assets/icon-only.png    (1024x1024 권장, 정사각형)"
    echo "   assets/splash.png       (2732x2732 권장, 중앙 로고)"
    echo "   assets/splash-dark.png  (선택, 다크모드용)"
    return 1
  fi

  if [ ! -f "assets/icon-only.png" ]; then
    log_warn "assets/icon-only.png 없음 (아이콘 생성 안 됨)"
  fi
  if [ ! -f "assets/splash.png" ]; then
    log_warn "assets/splash.png 없음 (스플래시 생성 안 됨)"
  fi

  log_step "@capacitor/assets 실행"
  npx @capacitor/assets generate --android

  log_step "Capacitor 동기화"
  npx cap sync android

  log_ok "아이콘/스플래시 적용 완료"
}

# ============================================================
# cmd_logcat — 폰 로그 실시간
# ============================================================
cmd_logcat() {
  if ! command -v adb >/dev/null 2>&1; then
    log_err "adb 미설치"
    exit 1
  fi
  local devices=$(adb devices | grep -c "device$" || true)
  if [ "$devices" -eq 0 ]; then
    log_err "연결된 기기 없음"
    exit 1
  fi

  log_section "📱 폰 logcat (Ctrl+C 로 종료)"
  log_info "필터: capacitor / chromium / console / 앱 패키지"
  echo ""

  adb logcat -c
  adb logcat -v time | grep --line-buffered -i -E \
    "capacitor|chromium|console|com.kfs.assettalk|net::|err"
}

# ============================================================
# cmd_info — APK 메타정보
# ============================================================
cmd_info() {
  require_android_dir
  local apk="$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"

  if [ ! -f "$apk" ]; then
    log_err "디버그 APK 가 없습니다 — 먼저 빌드하세요: $SCRIPT_NAME debug"
    return 1
  fi

  local aapt=""
  for v in 34.0.0 33.0.2 33.0.0; do
    if [ -x "$ANDROID_HOME/build-tools/$v/aapt" ]; then
      aapt="$ANDROID_HOME/build-tools/$v/aapt"
      break
    fi
  done
  if [ -z "$aapt" ]; then
    log_err "aapt 도구를 찾을 수 없습니다 (build-tools 미설치)"
    return 1
  fi

  log_section "📋 APK 정보"
  echo "파일: $apk"
  echo "크기: $(du -h "$apk" | cut -f1)"
  echo ""
  "$aapt" dump badging "$apk" | grep -E "^package:|sdkVersion|targetSdkVersion|application-label:|uses-permission" | head -20
}

# ============================================================
# cmd_install — 마지막 빌드 설치
# ============================================================
cmd_install() {
  require_android_dir
  if ! command -v adb >/dev/null 2>&1; then
    log_err "adb 미설치"
    return 1
  fi
  local apk="$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
  if [ ! -f "$apk" ]; then
    log_err "디버그 APK 없음 — 먼저 빌드: $SCRIPT_NAME debug"
    return 1
  fi
  log_section "📲 APK 설치"
  adb install -r "$apk"
  log_ok "설치 완료"
}

# ============================================================
# cmd_build — 통합 빌드 함수 (debug/release/aab/device)
# ============================================================
cmd_build() {
  local mode="$1"
  require_client_dir
  require_android_dir

  # versionCode/Name
  local VC="${VERSION_CODE:-$(date +%y%m%d%H)}"
  local VN="${VERSION_NAME:-1.0.0}"

  log_section "🛠️  빌드: $mode"
  echo "   versionCode: $VC"
  echo "   versionName: $VN"

  # 캐시 정리 정책
  #   release/aab/device 는 항상 정리 (배포 안전성)
  #   debug 는 CLEAN=1 일 때만 정리 (개발 속도)
  case "$mode" in
    release|aab|device)
      cmd_clean
      ;;
    debug)
      [ "$CLEAN" = "1" ] && cmd_clean
      ;;
  esac

  log_step "[1/3] Vite 웹 번들 빌드 (CAPACITOR=1)"
  cd "$CLIENT_DIR"
  CAPACITOR=1 npm run build
  [ -d "$CLIENT_DIR/dist" ] || { log_err "dist/ 빌드 실패"; exit 1; }
  log_ok "dist/"

  log_step "[2/3] cap sync android"
  npx cap sync android
  log_ok "동기화 완료"

  log_step "[3/3] Gradle 빌드"
  cd "$ANDROID_DIR"
  local GA="-PversionCode=$VC -PversionName=$VN"

  case "$mode" in
    release)
      [ -f "$CLIENT_DIR/release-key.jks" ] || {
        log_err "release-key.jks 없음 — '$SCRIPT_NAME keygen' 먼저 실행"
        exit 1
      }
      if [ -z "$KEYSTORE_PASS" ] || [ -z "$ALIAS_PASS" ]; then
        log_warn "KEYSTORE_PASS / ALIAS_PASS 환경변수 미설정"
        read -s -p "   Keystore 비밀번호: " KEYSTORE_PASS; echo ""
        read -s -p "   Alias 비밀번호:    " ALIAS_PASS;    echo ""
      fi
      ./gradlew assembleRelease $GA \
        -Pandroid.injected.signing.store.file="$CLIENT_DIR/release-key.jks" \
        -Pandroid.injected.signing.store.password="$KEYSTORE_PASS" \
        -Pandroid.injected.signing.key.alias=assettalk \
        -Pandroid.injected.signing.key.password="$ALIAS_PASS"
      local out="$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk"
      ;;

    aab)
      [ -f "$CLIENT_DIR/release-key.jks" ] || { log_err "release-key.jks 없음"; exit 1; }
      if [ -z "$KEYSTORE_PASS" ] || [ -z "$ALIAS_PASS" ]; then
        read -s -p "   Keystore 비밀번호: " KEYSTORE_PASS; echo ""
        read -s -p "   Alias 비밀번호:    " ALIAS_PASS;    echo ""
      fi
      ./gradlew bundleRelease $GA \
        -Pandroid.injected.signing.store.file="$CLIENT_DIR/release-key.jks" \
        -Pandroid.injected.signing.store.password="$KEYSTORE_PASS" \
        -Pandroid.injected.signing.key.alias=assettalk \
        -Pandroid.injected.signing.key.password="$ALIAS_PASS"
      local out="$ANDROID_DIR/app/build/outputs/bundle/release/app-release.aab"
      ;;

    device)
      ./gradlew assembleDebug $GA
      local out="$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
      if command -v adb >/dev/null 2>&1; then
        local n=$(adb devices | grep -c "device$" || true)
        if [ "$n" -gt 0 ]; then
          log_step "📲 adb install"
          adb install -r "$out"
          log_ok "기기 설치 완료"
        else
          log_warn "연결된 기기 없음"
        fi
      else
        log_warn "adb 미설치"
      fi
      ;;

    debug|*)
      ./gradlew assembleDebug $GA
      local out="$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
      ;;
  esac

  echo ""
  log_section "✅ 빌드 완료"
  echo "   versionCode: $VC"
  echo "   versionName: $VN"
  if [ -n "$out" ] && [ -f "$out" ]; then
    echo "   파일:        $out"
    echo "   크기:        $(du -h "$out" | cut -f1)"
  fi
}

# ============================================================
# 메인 디스패처
# ============================================================
main() {
  local cmd="${1:-debug}"
  shift || true

  case "$cmd" in
    help|--help|-h)
      show_help
      ;;
    version|--version|-v)
      show_version
      ;;
    doctor)
      cmd_doctor
      ;;
    clean)
      require_client_dir
      cmd_clean
      ;;
    init)
      require_client_dir
      cmd_init
      ;;
    reset)
      require_client_dir
      cmd_reset
      ;;
    keygen)
      require_client_dir
      cmd_keygen
      ;;
    assets)
      require_client_dir
      cmd_assets
      ;;
    logcat)
      cmd_logcat
      ;;
    info)
      require_client_dir
      cmd_info
      ;;
    install)
      require_client_dir
      cmd_install
      ;;
    debug|release|aab|device)
      cmd_build "$cmd"
      ;;
    *)
      log_err "알 수 없는 명령: $cmd"
      echo ""
      log_info "사용 가능한 명령:  $SCRIPT_NAME help"
      exit 1
      ;;
  esac
}

main "$@"
