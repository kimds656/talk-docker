# assetTalk v1.0.3 패치 패키지 (p22)

p1 ~ p21 변경분을 모두 포함한 **누적본**입니다. zip 안의 경로 그대로 각 프로젝트에 덮어쓰면 됩니다.

## 구성

| 경로 | 대상 |
|---|---|
| `server/server.js` | 서버 프로젝트 `server.js` |
| `sql/p3_cleanup.sql` | DB — 배포 직후 1회 실행 |
| `client/src/...` | 웹(React) 프로젝트 `src/...` |
| `flutter/lib/...` | Flutter 프로젝트(`assettalk-ios`) `lib/...` |
| `ios/Runner/Info.plist` | Flutter 프로젝트 `ios/Runner/Info.plist` |
| `make_allam_steps.bat` | 알림음 단계 파일 생성 스크립트 (아래 설명) |

## 배포 순서

1. 서버 `server.js` 반영 후 재기동
2. `sql/p3_cleanup.sql` 실행 — 끝의 검증 SELECT 가 모두 0 이면 `COMMIT`
3. 웹 `client/src` 반영 후 빌드·배포
4. Flutter `lib`, `ios/Runner/Info.plist` 반영
5. **`make_allam_steps.bat` 실행** (Android 알림음 파일 생성)
6. `pubspec.yaml` 버전 올리기 (예: `version: 1.0.4+209`) — 이름·코드 모두
7. `flutter analyze` → `flutter build appbundle --release` → Play Console 내부 테스트 업로드
8. iOS 빌드·심사 제출 → 심사 통과 후 웹 `InvitePage.jsx` 의 `IOS_SCHEME_READY = true` 로 바꿔 재배포

---

## make_allam_steps.bat

### 목적

앱이 **꺼져 있거나 백그라운드**일 때 오는 알림은 앱이 아니라 OS 가 소리를 냅니다.
Android 알림 채널은 소리 크기를 지정할 수 없어서, **크기를 미리 줄인 알림음 파일**로
단계별 채널을 만들고 서버가 사용자의 '엣셋톡 소리 크기' 설정에 맞는 채널로 푸시를 보냅니다.

이 스크립트는 **현재 100% 채널이 쓰는 원본**(`android\app\src\main\res\raw\allam.mp3`)으로 단계별 파일 3개를 만듭니다.
같은 폴더에 생성되므로 단계 간 음색이 원본과 동일합니다.

> `assets\sounds\allam.mp3`(앱 사용 중 재생용)와는 별개 파일입니다. 백그라운드 단계 파일은 반드시 `res\raw` 원본 기준으로 만듭니다.

| 생성 파일 | 크기 | 사용 채널 | 적용 슬라이더 범위 |
|---|---|---|---|
| (원본) `allam.mp3` | 100% | `at_chat_v2` | 88 ~ 100% |
| `allam_75.mp3` | 75% | `at_chat_v2_75` | 63 ~ 87% |
| `allam_50.mp3` | 50% | `at_chat_v2_50` | 38 ~ 62% |
| `allam_25.mp3` | 25% | `at_chat_v2_25` | 1 ~ 37% |
| (파일 없음) | 무음 | `at_chat_v2_0` | 0% (진동만) |

> 이 파일들이 없으면 해당 단계 알림이 기본 소리로 울리거나 빌드 시 리소스 오류가 납니다.

### 사전 준비 — ffmpeg 설치

PowerShell 에서 한 번만 실행:

```
winget install ffmpeg
```

설치 후 **새 터미널**을 열어 확인:

```
ffmpeg -version
```

### 실행

1. `make_allam_steps.bat` 를 Flutter 프로젝트 **루트**(`C:\PROJECT\source\talk_mobile\assettalk-ios`)에 복사
2. 원본 확인: `android\app\src\main\res\raw\allam.mp3` 가 있어야 함
3. 루트에서 실행:

```
cd C:\PROJECT\source\talk_mobile\assettalk-ios
make_allam_steps.bat
```

### 결과 확인

마지막에 아래 파일 목록이 출력되면 정상입니다.

```
android\app\src\main\res\raw\allam.mp3      (기존)
android\app\src\main\res\raw\allam_75.mp3
android\app\src\main\res\raw\allam_50.mp3
android\app\src\main\res\raw\allam_25.mp3
```

파일을 직접 재생해 소리 크기가 단계별로 작아지는지 들어보세요.

### 주의

- **파일 이름을 바꾸지 마세요.** 서버와 앱이 `allam_75 / allam_50 / allam_25` 이름으로 찾습니다
  (Android 리소스 규칙상 소문자·숫자·밑줄만 가능).
- **한 번 설치된 채널의 소리는 바뀌지 않습니다.** 나중에 알림음을 다른 소리로 바꾸려면
  파일 교체만으로는 기존 사용자에게 적용되지 않으므로, 앱(`local_notification_service.dart`)과
  서버(`sendPush`)의 채널 id 를 새 이름(예: `at_chat_v3_75`)으로 함께 올려야 합니다.
- 원본 `allam.mp3` 를 교체했다면 스크립트를 다시 실행해 단계 파일도 새로 만드세요.

### iOS (p20)

iOS 는 알림 채널이 없고 **서버가 푸시마다 사운드 파일을 지정**합니다. 같은 bat 실행 시 함께 생성됩니다.

| 단계 | 서버가 보내는 `aps.sound` | 번들 파일 |
|---|---|---|
| 100% | `allam.caf` | 기존 (없으면 생성) |
| 75 / 50 / 25% | `allam_75.caf` / `allam_50.caf` / `allam_25.caf` | `ios\Runner\` 에 생성 |
| 0% | 사운드 없음 | — (iOS 는 진동도 없음) |

형식: Linear PCM 16bit, 44.1kHz, 모노 (iOS 알림음은 30초 이하·caf/aiff/wav)

확인:

```
ffprobe -hide_banner ios\Runner\allam_50.caf
```

`pcm_s16le ... 44100 Hz, mono` 이면 정상.

**Mac(Xcode)에서 번들 등록 — 필수**

1. `ios/Runner.xcworkspace` 열기
2. 왼쪽 **Runner** 폴더에 `allam_75.caf`, `allam_50.caf`, `allam_25.caf` 드래그
3. **Copy items if needed** 체크, **Add to targets: Runner** 체크
4. Runner 타깃 › Build Phases › **Copy Bundle Resources** 에 3개 파일이 있는지 확인

> 폴더에 복사만 하면 앱에 포함되지 않습니다.

**서버 적용 시점 — 환경변수**

파일이 없는 구버전 iOS 앱에 단계 파일명을 보내면 **기본 알림음**이 울리므로, 서버는 기본적으로 iOS 에 기존 `allam.caf` 를 보냅니다.
**단계 파일이 포함된 iOS 앱이 심사를 통과해 배포된 뒤** 서버 환경변수를 켜고 재기동하세요.

```
IOS_PUSH_VOLUME_STEPS=1
```

참고: 볼륨은 사용자 단위 저장 — Android·iPhone 을 같이 쓰면 마지막에 바꾼 값이 두 기기 모두에 적용됩니다. iPhone 무음 스위치가 켜져 있으면 단계와 무관하게 소리가 나지 않습니다.

### 문제 해결

| 증상 | 조치 |
|---|---|
| `'ffmpeg'은(는) ... 인식되지 않습니다` | ffmpeg 설치 후 **새 터미널**에서 실행. 그래도 안 되면 PC 재로그인 |
| `[ERROR] ffmpeg not found in PATH` | winget 설치 직후 같은 창에서 실행한 경우. **터미널을 닫고 새로 연 뒤** 다시 실행 |
| `[ERROR] Source not found` | 프로젝트 루트에서 실행했는지, `res\raw\allam.mp3` 가 있는지 확인 |
| 한글이 깨진 명령 오류(`'蹂??...'`) | p18 이전 bat(한글 주석 UTF-8) 문제 — p19 bat 로 교체 |
| 단계별 소리 차이가 작게 느껴짐 | 정상 범위(25% = 약 -12dB). 더 작게 원하면 bat 의 `volume=` 값을 낮춰 다시 생성 |
| 백그라운드 알림이 계속 100% 로 울림 | ① 서버 배포 여부 ② 앱에서 슬라이더를 한 번 움직였는지 ③ DB `SELECT push_volume FROM users WHERE username='...'` 값 확인 |
| 설정에서 특정 단계 알림이 안 옴 | 휴대폰 설정 › 앱 › 엣셋톡 › 알림 에서 '채팅 알림 (소리 NN%)' 채널이 꺼져 있지 않은지 확인 |

---

## 서버 측 동작 요약 (참고)

- `users.push_volume` 컬럼 — 서버 기동 시 자동 추가 (NULL = 구버전 앱·미동기화 → 기존 100% 채널)
- `PUT /api/me/push-volume` `{ volume: 0~100 }` — 앱이 슬라이더 변경 시·메인 진입 시 동기화
- `sendPush` — 통화가 아닌 푸시에 사용자 단계별 Android `channelId` / `sound`, iOS `aps.sound`(환경변수 `IOS_PUSH_VOLUME_STEPS=1` 일 때) 지정

---

# 빌드 · 배포 운영 가이드

> **보안**: 계정·비밀번호·토큰·API 키는 이 문서에 적지 않습니다. 사내 비밀번호 관리 도구에 별도로 보관하세요.
> 아래 `<...>` 표시는 실제 값으로 바꿔 사용합니다.

## 1. 서버 (talk-docker, 172.20.200.140)

```bash
ssh talkuser@172.20.200.140
cd /data1/talk-docker/docker
```

| 대상 | 명령 |
|---|---|
| 서버 | `docker compose build --no-cache talk-server && docker compose up -d --force-recreate talk-server` |
| 웹 클라이언트 | 아래 "웹 빌드" 참고 |
| LiveKit | `docker compose build --no-cache talk-livekit && docker compose up -d --force-recreate talk-livekit` |
| coturn | `docker compose build --no-cache talk-coturn && docker compose up -d --force-recreate talk-coturn` |
| 전체 재생성 | `cd /data1/talk-docker && ./docker_recreate.sh` |
| 서버 로그 | `docker logs -f talk-server` |

**웹 빌드**

```bash
cd /data1/talk-docker/client
rm -rf dist/ node_modules/.vite .vite
npm run build

cd /data1/talk-docker/docker
docker compose build --no-cache talk-client
docker rm -f talk-client && docker compose up -d --force-recreate talk-client
```

**DB 마이그레이션 SQL 실행**

```bash
docker exec -i talk-db psql -U talkuser -d talk < <파일명>.sql
```

**디스크 정리** (빌드 실패·용량 부족 시)

```bash
df -h /
docker system df
docker builder prune -af     # 빌드 캐시 (npm install 실패의 주원인)
docker system prune -f       # 중단 컨테이너·dangling 이미지·미사용 네트워크
```

## 2. 데스크톱 (Electron)

```powershell
cd C:\PROJECT\source\talk-desktop
npm run build
```

## 3. Android (Windows)

**Flutter 설치 (최초 1회)**

```powershell
winget install Google.Flutter
$env:Path += ";C:\flutter\bin"
flutter --version
```

**클린 빌드**

```powershell
cd C:\PROJECT\source\talk_mobile\assettalk-ios
Get-Process java,dart,kotlin* -ErrorAction SilentlyContinue | Stop-Process -Force
flutter clean
flutter pub get
flutter build appbundle --release     # Play Console 업로드용 (.aab)
flutter build apk --release           # 직접 설치용 (.apk)
```

빌드가 꼬였을 때 (Gradle 잠김 등):

```powershell
cd android; .\gradlew --stop; cd ..
adb kill-server
Remove-Item .\build, .\.dart_tool, .\android\.gradle, .\android\app\build -Recurse -Force -ErrorAction SilentlyContinue
```

**빌드 실패 — 파일 잠금 오류**

```
ERROR: Resource and asset merger: ...\build\app\intermediates\...\values.xml:
다른 프로세스가 파일을 사용 중이기 때문에 프로세스가 액세스 할 수 없습니다
Execution failed for task ':app:mergeReleaseResources'.
```

원인: 이전 빌드를 **Ctrl+C 로 중단**하면 Gradle 데몬(java)이 살아남아 `build` 폴더를 잡고 있음.
이때 `flutter clean` 도 `build` 를 지우지 못함 (로그에 `Deleting build...` 가 없음).

```powershell
cd C:\PROJECT\source\talk_mobile\assettalk-ios

# 1) Gradle 데몬 종료
cd android; .\gradlew --stop; cd ..

# 2) 남은 java/dart/kotlin 프로세스 강제 종료
Get-Process java,dart,kotlin* -ErrorAction SilentlyContinue | Stop-Process -Force
adb kill-server

# 3) 빌드 산출물 삭제
Remove-Item .\build, .\.dart_tool, .\android\.gradle, .\android\app\build -Recurse -Force -ErrorAction SilentlyContinue

# 4) 다시 빌드
flutter pub get
flutter build appbundle --release
```

그래도 같은 오류가 나면:

| 원인 | 조치 |
|---|---|
| Android Studio / VS Code 가 프로젝트를 열고 있음 | 둘 다 닫고 재시도 |
| 백신(Windows Defender) 이 빌드 파일 검사 중 | Windows 보안 › 바이러스 및 위협 방지 › 설정 관리 › 제외 추가 › 폴더: `C:\PROJECT\source\talk_mobile\assettalk-ios` (빌드 속도도 개선) |
| OneDrive 등 동기화 폴더 | 프로젝트 폴더를 동기화 대상에서 제외 |
| 여전히 잠김 | PC 재부팅 후 3)~4) 만 실행 |

> 빌드(4~5분) 중에는 Ctrl+C 로 끊지 않기. 끊었다면 다음 빌드 전에 1)~2) 먼저 실행.

앱 아이콘 재생성: `dart run flutter_launcher_icons`

**기기에 직접 설치**

```powershell
adb uninstall com.kfs.assettalk.app
adb install build\app\outputs\flutter-apk\app-release.apk
```

**Play Console 업로드 (내부 테스트)**

1. `pubspec.yaml` 의 `version` 을 이름·코드 모두 올림 (예: `1.0.4+209`) — 이전 출시보다 versionCode 가 커야 함
2. `flutter build appbundle --release`
3. https://play.google.com/console → 테스트 › 내부 테스트 › 새 버전 만들기
4. `build\app\outputs\bundle\release\app-release.aab` 업로드 → 출시
5. 테스터: [테스터] 탭 › 이메일 목록(Google 계정) › 참여 링크 공유

## 4. 소스 전송 (PC → GitHub → MacinCloud)

**PC (Windows)**

```powershell
git add .
git commit -m "iOS 빌드 소스 <날짜>"
git push origin main
```

> 원격 URL 에 토큰을 넣지 말고 `https://github.com/kimds656/assettalk-ios.git` 으로 설정한 뒤,
> push 시 Git Credential Manager 로그인 창에서 인증하세요.
> 토큰 발급·폐기: https://github.com/settings/tokens

**MacinCloud** (`NY489.macincloud.com`, 계정은 별도 보관)

```bash
cd /Users/user950337/Downloads/assettalk-ios/assettalk-ios
git pull origin main
git status
grep "^version:" pubspec.yaml      # 버전 확인
```

로컬 변경 때문에 pull 이 막힐 때 (자동 생성 파일 되돌림):

```bash
git checkout -- ios/Podfile.lock ios/Runner.xcodeproj/project.pbxproj pubspec.lock
git checkout -- "ios/Runner.xcworkspace/xcshareddata/swiftpm/Package.resolved"
git pull origin main
```

## 5. iOS 빌드 · 업로드 (MacinCloud)

```bash
cd /Users/user950337/Downloads/assettalk-ios/assettalk-ios
flutter clean
flutter pub get
flutter precache --ios
cd ios && pod install && cd ..
flutter build ipa --export-options-plist=ExportOptions.plist
open build/ios/archive/Runner.xcarchive
```

Pod 오류 시:

```bash
cd ios
rm -rf Pods Podfile.lock .symlinks
pod install --repo-update
cd ..
grep -i webrtc ios/Podfile.lock     # WebRTC-SDK 버전 확인
```

서명 없이 빌드만 확인: `flutter build ios --release --no-codesign`

**App Store Connect 업로드**

1. `open ios/Runner.xcworkspace`
2. Product › Archive → Distribute App → App Store Connect → Distribute
3. https://appstoreconnect.apple.com → TestFlight › 빌드 › iOS
4. 앱 암호화 문서: **"위에 언급된 알고리즘에 모두 해당하지 않음"** 선택

**번들 리소스 등록 (Xcode, 공통 절차)**

`allam*.caf`, `incoming.caf`, `outgoing.caf`, `GoogleService-Info.plist` 등은 폴더 복사만으로 앱에 포함되지 않습니다.

1. Runner 그룹에 파일 드래그
2. **Copy items if needed** · **Add to targets: Runner** 체크
3. Runner 타깃 › Build Phases › **Copy Bundle Resources** 에 있는지 확인

**Mac 에서 알림음 변환 (ffmpeg 불필요)**

```bash
cd android/app/src/main/res/raw
afinfo allam.mp3                                            # 정상 mp3 인지
afconvert -f caff -d LEI16@44100 -c 1 allam.mp3 ../../../../../../ios/Runner/allam.caf
afinfo ../../../../../../ios/Runner/allam.caf               # 30초 미만 확인
```

벨소리(incoming/outgoing)도 같은 형식 권장: `afconvert -f caff -d LEI16@44100 -c 1 incoming.mp3 incoming.caf`
(IMA4 `-d ima4` 는 용량이 작지만 기기에 따라 호환성 문제가 있었음)

**GoogleService-Info.plist 점검** (푸시 안 올 때)

```bash
ls -la ios/Runner/GoogleService-Info.plist                              # 파일 존재
grep "GoogleService-Info" ios/Runner.xcodeproj/project.pbxproj          # 프로젝트 등록
grep -ri "GoogleService" .gitignore ios/.gitignore 2>/dev/null          # gitignore 로 빠졌는지
```

**시뮬레이터**

```bash
open -a Simulator
xcrun simctl boot "iPad Pro 13-inch (M4)"
flutter devices
flutter run -d "iPad Pro 13-inch (M4)"
```

## 6. 로그 수집

**Android (adb)**

```powershell
chcp 65001
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
New-Item -ItemType Directory -Force -Path .\logs | Out-Null

adb logcat -c                                                   # 테스트 직전 버퍼 비우기
adb logcat --pid=$(adb shell pidof -s com.kfs.assettalk.app)    # 앱 프로세스만
adb logcat | Select-String -Pattern "flutter|assetTalk"
```

통화 수신 디버깅 (재현 후 `-d` 로 덤프):

```powershell
adb logcat -d | Select-String "CALL-DEBUG|LocalNotif|FCM|showIncoming|bgSend|call_accept|call_reject|acceptIncoming|acceptActive|voice_call|Callkit|FullScreen" |
  Out-File -Encoding utf8 .\logs\call_<케이스>.txt
```

| 케이스 | 상황 |
|---|---|
| 1 | 화면 꺼짐 + 앱 종료 |
| 2 | 화면 꺼짐 + 앱 실행 중 |
| 3 | 홈 화면 + 앱 종료 |
| 4 | 홈 화면 + 앱 실행 중 |
| 5 | 앱 포그라운드 |

설치 버전 확인: `adb shell dumpsys package com.kfs.assettalk.app | findstr versionCode`

**iOS (Windows 에서)**

```powershell
pip install -U pymobiledevice3
$env:PYTHONUTF8="1"; $env:PYTHONIOENCODING="utf-8"; chcp 65001

pymobiledevice3 usbmux list                                  # 기기 확인 (adb devices)
pymobiledevice3 syslog live -o ios.log --no-debug -pn Runner # 앱 로그만 파일로
```

iTunes(https://support.apple.com/ko-kr/106372) 설치 필요. 대안: libimobiledevice-win32 (`idevicesyslog.exe`).

## 7. 네트워크 · 방화벽 (통화 연결 문제)

**포트 포워딩 (LiveKit)**

```bash
iptables -t nat -A PREROUTING -p udp --dport 7882 -j DNAT --to-destination 172.20.200.140:7882
iptables -t nat -A PREROUTING -p tcp --dport 7881 -j DNAT --to-destination 172.20.200.140:7881
iptables -A FORWARD -p udp -d 172.20.200.140 --dport 7882 -j ACCEPT
iptables -A FORWARD -p tcp -d 172.20.200.140 --dport 7881 -j ACCEPT
```

**firewalld (TURN)**

```bash
sudo firewall-cmd --permanent --add-port=5349/tcp
sudo firewall-cmd --permanent --add-port=5349/udp
sudo firewall-cmd --permanent --add-port=60000-61000/udp
sudo firewall-cmd --reload
sudo firewall-cmd --list-all
```

**서버에서 패킷 도착 확인**

```bash
sudo tcpdump -ni any 'udp port 3478 and not host 172.20.200.140' -c 20
sudo tcpdump -ni any 'tcp port 5349 and not host 172.20.200.140' -c 20
sudo tcpdump -ni any 'udp and portrange 60000-61000 and not host 172.20.200.140' -c 20
sudo iptables -L INPUT -n --line-numbers | head -40
```

**휴대폰에서 포트 도달 확인 (adb)**

```powershell
adb shell "for p in 443 50443 5349 3478 7881 7882; do nc -w 3 talk.k-fs.co.kr `$p </dev/null && echo `$p OK || echo `$p FAIL; done"
adb shell nslookup talk.k-fs.co.kr
adb shell ip route
```

| 포트 | 용도 |
|---|---|
| 50443 | 웹·API (HTTPS) |
| 3478 / 5349 | TURN (coturn) |
| 7881 tcp / 7882 udp | LiveKit |
| 60000-61000 udp | TURN 릴레이 |

## 8. DB 점검

```bash
cd /data1/talk-docker/docker

# FCM 토큰 등록 여부 (푸시 안 올 때)
docker compose exec talk_db psql -U talkuser -d talk \
  -c "SELECT id, user_id, platform, right(token,12) AS tail, updated_at FROM push_tokens ORDER BY updated_at DESC;"

# 백업 동작
docker ps --filter name=talk-db-backup
docker exec talk-db-backup crontab -l
ls -lht /data1/talk-docker/backup/db | head
docker logs --tail 50 talk-db-backup
docker exec talk-db-backup /usr/local/bin/backup.sh; echo "exit=$?"   # 수동 실행
```

## 9. 테스트 API

```bash
# ERP 알림
curl -i -X POST https://talk.k-fs.co.kr:50443/talk/api/erp/notify \
  -H "Content-Type: application/json" -H "x-api-key: <ERP_NOTIFY_KEY>" \
  -d '{"email":"<수신자 이메일>","title":"결재 요청","message":"전표 #123 승인 바랍니다."}'

# 메시지 발신 (ERP → 엣셋톡)
curl -X POST https://talk.k-fs.co.kr:50443/talk/api/sendmsg \
  -H "Content-Type: application/json" -H "X-API-Key: <SENDMSG_KEY>" \
  -d '{"email":"<수신자 이메일>","title":"결재요청","body":"휴가 신청 도착","fromEmail":"erp@k-fs.co.kr"}'
```
