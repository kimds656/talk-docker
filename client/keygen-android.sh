#!/bin/bash
# ============================================================
# assetTalk Android 릴리즈 서명 키 생성
# 최초 1회만 실행 — 생성된 release-key.jks 는 안전하게 보관
# ============================================================

KEYSTORE="release-key.jks"
ALIAS="assettalk"
VALIDITY=9125   # 25년 (Google Play 요구: 2033년 10월 이후 만료)

if [ -f "$KEYSTORE" ]; then
  echo "⚠️  $KEYSTORE 이미 존재합니다. 덮어쓰지 않습니다."
  exit 0
fi

echo "🔑 릴리즈 서명 키 생성 중..."
echo "   파일: $KEYSTORE"
echo "   별칭: $ALIAS"
echo "   유효기간: $VALIDITY 일 (약 25년)"
echo ""

keytool -genkey -v \
  -keystore "$KEYSTORE" \
  -alias "$ALIAS" \
  -keyalg RSA \
  -keysize 2048 \
  -validity $VALIDITY \
  -dname "CN=assetTalk, OU=KFS, O=Korean Fund Service, L=Seoul, ST=Seoul, C=KR"

echo ""
echo "✅ $KEYSTORE 생성 완료"
echo ""
echo "⚠️  중요 보안 안내:"
echo "   1. $KEYSTORE 파일을 반드시 안전한 곳에 백업하세요"
echo "   2. .gitignore 에 release-key.jks 추가 확인"
echo "   3. 비밀번호를 분실하면 앱 업데이트가 불가능합니다"
echo ""
