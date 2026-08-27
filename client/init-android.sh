#!/bin/bash
# ============================================================
# assetTalk Android 개발환경 초기화 스크립트
#
# 동작:
#   1. 사전 정리 (capacitor.config.json 삭제, dockerignore 이름 수정)
#   2. dist/ 빌드
#   3. npx cap add android (android/ 폴더 생성)
#   4. 보안/빌드 하드닝 템플릿 적용
#   5. 다음 수동 작업 안내
#
# 사용법:
#   client/ 디렉토리에서 실행
#   bash /path/to/init-android/init-android.sh
# ============================================================

set -e

# 이 스크립트의 위치 (템플릿 폴더 찾기용)
INIT_DIR="$(cd "$(dirname "$0")" && pwd)"
TEMPLATES="$INIT_DIR/templates"

# 적용 대상 = 현재 디렉토리 (client/)
TARGET="$(pwd)"

if [ ! -f "$TARGET/package.json" ]; then
  echo "❌ client/ 디렉토리에서 실행해주세요"
  echo "   현재 위치: $TARGET"
  exit 1
fi

if ! grep -q "\"@capacitor/android\"" "$TARGET/package.json"; then
  echo "❌ package.json 에 @capacitor/android 의존성이 없습니다"
  exit 1
fi

echo "=========================================="
echo " assetTalk Android 개발환경 초기화"
echo " 대상: $TARGET"
echo "=========================================="
echo ""

# ── 0. 백업 ─────────────────────────────────────────────────
BACKUP_DIR="$TARGET/.init-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
echo "📦 백업: $BACKUP_DIR"

# 기존 android/ 가 비어있지 않으면 백업
if [ -d "$TARGET/android" ] && [ -n "$(ls -A "$TARGET/android" 2>/dev/null)" ]; then
  echo "   기존 android/ 백업 중..."
  cp -r "$TARGET/android" "$BACKUP_DIR/android"
  rm -rf "$TARGET/android"
fi

# 주요 변경 대상 파일 백업
for f in capacitor.config.json capacitor.config.ts dockerignore .dockerignore \
         build-android.sh keygen-android.sh variables.gradle; do
  [ -f "$TARGET/$f" ] && cp "$TARGET/$f" "$BACKUP_DIR/$f" 2>/dev/null || true
done
echo ""

# ── 1. 사전 정리 ────────────────────────────────────────────
echo "🔧 [1/6] 사전 정리..."

# capacitor.config.json 삭제 — .ts 만 사용
if [ -f "$TARGET/capacitor.config.json" ]; then
  rm "$TARGET/capacitor.config.json"
  echo "   ✅ capacitor.config.json 제거 (capacitor.config.ts 사용)"
fi

# dockerignore → .dockerignore (점 누락 수정)
if [ -f "$TARGET/dockerignore" ] && [ ! -f "$TARGET/.dockerignore" ]; then
  mv "$TARGET/dockerignore" "$TARGET/.dockerignore"
  # release-key.jks 명시 차단 추가
  grep -q "release-key.jks" "$TARGET/.dockerignore" || echo "release-key.jks" >> "$TARGET/.dockerignore"
  echo "   ✅ dockerignore → .dockerignore (release-key.jks 명시 차단 추가)"
fi

# client/variables.gradle 임시 파일 (루트에 잘못 위치한 경우) 제거
# — 어차피 cap add android 후 templates/ 에서 정식 위치(android/)로 복사함
if [ -f "$TARGET/variables.gradle" ]; then
  rm "$TARGET/variables.gradle"
  echo "   ✅ client/variables.gradle 제거 (android/ 안으로 정식 이동될 예정)"
fi

# .bak 파일 정리
BAK_COUNT=$(find "$TARGET" -name "*.bak" \
              -not -path "*/node_modules/*" \
              -not -path "*/.init-backup-*" 2>/dev/null | wc -l)
if [ "$BAK_COUNT" -gt 0 ]; then
  find "$TARGET" -name "*.bak" \
    -not -path "*/node_modules/*" \
    -not -path "*/.init-backup-*" \
    -delete 2>/dev/null || true
  echo "   ✅ .bak 파일 $BAK_COUNT 개 정리"
fi
echo ""

# ── 2. node_modules 확인 ────────────────────────────────────
echo "🔧 [2/6] 의존성 확인..."
if [ ! -d "$TARGET/node_modules" ]; then
  echo "   node_modules 없음 → npm ci 실행"
  npm ci 2>&1 | tail -5
fi
echo "   ✅ node_modules 준비 완료"
echo ""

# ── 3. Vite dist/ 빌드 ──────────────────────────────────────
echo "🔧 [3/6] Vite 빌드 (cap add android 가 webDir 을 요구)..."
CAPACITOR=1 npm run build 2>&1 | tail -10
[ -d "$TARGET/dist" ] || { echo "❌ dist/ 빌드 실패"; exit 1; }
echo "   ✅ dist/ 빌드 완료"
echo ""

# ── 4. Capacitor android 플랫폼 추가 ────────────────────────
echo "🔧 [4/6] npx cap add android..."
npx cap add android 2>&1 | tail -10
[ -d "$TARGET/android/app" ] || { echo "❌ cap add android 실패"; exit 1; }
echo "   ✅ android/ 폴더 생성"
echo ""

# ── 5. 하드닝 템플릿 적용 ───────────────────────────────────
echo "🔧 [5/6] 보안/빌드 하드닝 템플릿 적용..."

apply_template() {
  local rel="$1"
  local src="$TEMPLATES/$rel"
  local dst="$TARGET/$rel"
  [ -f "$src" ] || { echo "   ⚠️  템플릿 누락: $rel"; return; }
  mkdir -p "$(dirname "$dst")"
  cp "$src" "$dst"
  echo "   ✅ $rel"
}

apply_template "android/variables.gradle"
apply_template "android/build.gradle"
apply_template "android/gradle.properties"
apply_template "android/gradle/wrapper/gradle-wrapper.properties"
apply_template "android/app/build.gradle"
apply_template "android/app/proguard-rules.pro"
apply_template "android/app/src/main/AndroidManifest.xml"
apply_template "android/app/src/main/res/xml/file_paths.xml"
apply_template "android/app/src/main/res/xml/data_extraction_rules.xml"
apply_template "android/app/src/main/res/xml/backup_rules.xml"

# build-android.sh 도 개선판으로 교체
cp "$INIT_DIR/build-android.sh" "$TARGET/build-android.sh"
chmod +x "$TARGET/build-android.sh"
echo "   ✅ build-android.sh (versionCode 자동 주입)"
echo ""

# ── 6. cap sync 로 capacitor.config.ts 반영 ─────────────────
echo "🔧 [6/6] npx cap sync android (capacitor.config.ts 반영)..."
npx cap sync android 2>&1 | tail -10

# 적용 확인 — capacitor.config.ts 의 allowMixedContent / captureInput 등이 들어갔는지
if grep -q "allowMixedContent" "$TARGET/android/app/src/main/assets/capacitor.config.json" 2>/dev/null; then
  echo "   ✅ capacitor.config.ts 의 보안 설정이 안드로이드에 반영됨"
else
  echo "   ⚠️  capacitor.config.ts 설정이 반영되지 않은 것 같습니다 — 수동 확인 필요"
fi
echo ""

# ── .gitignore 보강 ─────────────────────────────────────────
if [ ! -f "$TARGET/.gitignore" ]; then
  cat > "$TARGET/.gitignore" <<'EOF'
node_modules/
dist/
.env
.env.*
!.env.example
*.log
*.bak
.DS_Store
.vscode/
.idea/

# Android — cap sync 시 재생성되거나 머신 종속
android/app/build/
android/build/
android/.gradle/
android/local.properties
android/capacitor-cordova-android-plugins/build/

# 서명 키
*.jks
*.keystore
release-key.jks

# 초기화 백업
.init-backup-*
.sprint0-backup-*
EOF
  echo "📄 .gitignore 신규 생성"
else
  for entry in ".init-backup-*" "android/local.properties" "android/app/build/" \
               "android/.gradle/" "*.jks" "release-key.jks"; do
    grep -qxF "$entry" "$TARGET/.gitignore" 2>/dev/null || echo "$entry" >> "$TARGET/.gitignore"
  done
  echo "📄 .gitignore 보강"
fi

# ── 완료 메시지 ─────────────────────────────────────────────
echo ""
echo "=========================================="
echo " ✅ 안드로이드 초기화 완료"
echo "=========================================="
echo ""
echo "📋 다음 수동 작업:"
echo ""
echo "  1) google-services.json 배치"
echo "     • Firebase 콘솔(assettalk-f207f) → 프로젝트 설정 → Android 앱"
echo "     • 다운로드한 파일을 다음 경로로 저장:"
echo "       $TARGET/android/app/google-services.json"
echo ""
echo "  2) (릴리즈 빌드 시) 서명 키 생성"
echo "     cd $TARGET"
echo "     ./keygen-android.sh"
echo "     # 비밀번호 입력 후 release-key.jks 가 생성됨 — 안전한 곳에 백업"
echo ""
echo "  3) 디버그 빌드 검증"
echo "     ./build-android.sh debug"
echo ""
echo "  4) Firebase API 키 제한 (보안 — 앱 출시 전 필수)"
echo "     https://console.cloud.google.com/apis/credentials"
echo "     • 패키지명: com.kfs.assettalk"
echo "     • SHA-1: keytool -list -v -keystore release-key.jks -alias assettalk | grep SHA1"
echo ""
echo "🔙 롤백 필요 시:"
echo "   rm -rf android/"
echo "   cp -r $BACKUP_DIR/android ."
echo "   cp $BACKUP_DIR/* . 2>/dev/null"
echo ""
