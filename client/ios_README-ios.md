# assetTalk iOS 빌드 가이드

> **iOS 빌드는 macOS 에서만 가능합니다** (Apple 라이선스 정책).
> 이 문서는 Mac 확보 후 30분 안에 첫 빌드를 마칠 수 있도록 작성되었습니다.

---

## 사전 준비 (Mac 에서 1회만, 약 20분)

### 1. Xcode 설치
- Mac App Store 에서 **Xcode** 검색 → 설치 (약 8GB)
- 설치 후 1회 실행 → Apple ID 로그인 + 라이선스 동의

### 2. 도구 설치
```bash
# Command Line Tools
xcode-select --install

# CocoaPods (Capacitor 의 Pod 의존성 관리자)
sudo gem install cocoapods

# 확인
xcodebuild -version          # Xcode 15+
pod --version                # 1.15+
node --version               # 20+
```

---

## 첫 셋업 (Mac 에서 1회만, 약 5분)

```bash
cd client

# (1) 자동 셋업 — cap add ios + Info.plist + 아이콘 + Pod 설치
chmod +x ios-setup.sh build-ios.sh
./ios-setup.sh
```

`ios-setup.sh` 가 자동으로 처리하는 작업:
1. `npm install`
2. `npm run build:app` (dist/ 생성)
3. `npx cap add ios` (Xcode 프로젝트 생성)
4. `Info.plist.template` → `ios/App/App/Info.plist` 복사 (권한·ATS·백그라운드 모드)
5. `ios/AppIcon.appiconset` → `ios/App/App/Assets.xcassets/AppIcon.appiconset`
6. `npx cap sync ios` (Pod 설치)

### Xcode 에서 1회 작업 (서명 설정)
```bash
npm run cap:ios              # workspace 자동 열림
```

Xcode 에서:
1. 좌측 트리 **App** 프로젝트 클릭
2. **Signing & Capabilities** 탭
3. **Team** 드롭다운 → 본인 Apple ID 선택 (없으면 "Add an Account...")
4. **+ Capability** 버튼 → 다음 두 개 추가:
   - **Push Notifications**
   - **Background Modes** → "Remote notifications", "Voice over IP" 체크

이후 Git 커밋 (한 번만):
```bash
cd ..
git add client/ios/
git commit -m "scaffold ios project"
git push
```

---

## 일상 빌드

### 시뮬레이터
```bash
npm run cap:run:ios          # iPhone 15 Pro 시뮬레이터에서 자동 실행
# 또는
./build-ios.sh
```

### 실기기
```bash
# iPhone 을 Mac 에 USB 연결 → "이 컴퓨터를 신뢰" 허용
./build-ios.sh device

# iPhone 처음 사용 시: 설정 → 일반 → VPN 및 기기 관리 → 본인 Apple ID 신뢰
```

### 라이브 리로드 (코드 수정 즉시 반영)
```bash
# 터미널 1
npm run dev                  # Vite dev server 띄우기

# 터미널 2 — Mac 의 사내 IP 확인 후
CAP_LIVE_HOST=192.168.0.10 ./build-ios.sh live
```

코드 저장 → 시뮬레이터/기기에 즉시 반영 (HMR).

---

## 배포 빌드 (Apple Developer Program $99/년 필요)

### TestFlight 베타 배포
```bash
export TEAM_ID="ABCDEF1234"                          # Apple Developer 콘솔에서 확인
export ASC_API_KEY_ID="ABCD12EFGH"                   # App Store Connect → Users and Access → Keys
export ASC_API_ISSUER_ID="abcdef12-3456-..."         # 같은 페이지
export ASC_API_KEY_PATH="$HOME/AuthKey_ABCD12EFGH.p8" # 발급받은 .p8 파일

./build-ios.sh testflight    # archive → ipa → TestFlight 자동 업로드
```

5~15분 후 App Store Connect 에 새 빌드가 나타나며, TestFlight 앱으로 베타 테스터에게 배포 가능.

### App Store 정식 배포
TestFlight 업로드와 동일하나, App Store Connect 에서 "심사 제출" 단계 추가.

---

## 캐시 정리

```bash
./build-ios.sh clean         # dist/, ios/App/build/, DerivedData 정리
DEEP_CLEAN=1 ./build-ios.sh clean   # 추가로 Pods/, Podfile.lock 정리
```

---

## Mac 없이 자동 빌드 (GitHub Actions)

`.github/workflows/ios-release.yml` 작성으로 코드 푸시 시 자동 빌드/배포 가능. 자세한 내용은 별도 요청 시 추가 작성.

핵심:
- `runs-on: macos-latest` — GitHub 가 Mac 가상머신 자동 제공
- 인증서·프로파일은 `secrets.IOS_P12_BASE64` 등 GitHub Secrets 에 저장
- 태그 푸시 (`v1.0.0`) 시 자동으로 archive → ipa → TestFlight 업로드

---

## 자주 막히는 지점

| 증상 | 해결 |
|---|---|
| `pod install` 에러 (Apple Silicon) | `cd ios/App && arch -x86_64 pod install` |
| `cap add ios` 실패 (이미 존재) | `rm -rf ios/App` 후 다시 |
| Xcode "Untrusted Developer" | iPhone 설정 → 일반 → VPN 및 기기 관리 → 신뢰 |
| 시뮬레이터 흰 화면 | `./build-ios.sh clean` 후 다시 |
| Archive 메뉴 비활성화 | 디바이스 → "Any iOS Device (arm64)" |
| 한글 입력 깨짐 | iOS 는 보통 OK, 발생 시 시뮬레이터 재시작 |
| Push 알림 안 옴 | Apple Dev 콘솔 → Keys → APNs Auth Key 발급 + 서버 측 환경변수 등록 |

---

## 안드로이드와의 대응 표

| 안드로이드 | iOS |
|---|---|
| `keystorePath` 의 `release-key.jks` | Apple Developer 콘솔 → Certificates → .p12 |
| `AndroidManifest.xml` 권한 | `Info.plist` 의 `NS*UsageDescription` |
| `app/build.gradle` | `App.xcodeproj` (Xcode 가 GUI 로 관리) |
| `gradlew assembleRelease` | `xcodebuild ... archive` |
| `app-release.apk` | `App.ipa` |
| Play Store 업로드 | App Store Connect → TestFlight → 심사 |
| Google Play Console | App Store Connect |

---

## 디렉토리 구조 (셋업 완료 후)

```
client/
├── android/                          ← 이미 있음
├── ios/
│   ├── AppIcon.appiconset/           ← 아이콘 원본 (이미 있음)
│   ├── Info.plist.template           ← 권한·ATS·백그라운드 모드 (이미 있음)
│   └── App/                          ← cap add ios 가 생성
│       ├── App.xcodeproj/
│       ├── App.xcworkspace/          ← ★ 항상 이걸로 열기
│       ├── Podfile
│       ├── Pods/                     ← gitignore (.gitignore 자동 생성)
│       └── App/
│           ├── AppDelegate.swift
│           ├── Info.plist            ← template 에서 복사됨
│           ├── Assets.xcassets/
│           │   └── AppIcon.appiconset/  ← 아이콘 복사됨
│           ├── Base.lproj/
│           │   └── LaunchScreen.storyboard
│           └── public/               ← dist/ 가 cap sync 시 복사
├── ios-setup.sh                      ← 1회 자동 셋업
├── build-ios.sh                      ← 일상 빌드
├── capacitor.config.ts               ← iOS 블록 포함
└── package.json                      ← cap:run:ios 등 스크립트 포함
```