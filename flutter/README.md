# assetTalk Mobile (Flutter)

기업 메신저 **assetTalk** 의 React/Capacitor 웹 버전을 Flutter로 전환한 모바일 앱 프로젝트입니다.
KakaoTalk 벤치마크 UX, 멀티테넌트 (사내 / ERP 협업 / 파트너) 색상 코딩, 음성/영상 통화, 쪽지, 메모를 모두 포함합니다.

---

## 빠른 시작

```bash
# 1) 의존성 설치
flutter pub get

# 2) 디바이스 / 시뮬레이터 실행
flutter run

# (선택) iOS 빌드 시
cd ios && pod install && cd ..
```

> Flutter SDK 3.16 이상 필요 · Dart 3.2 이상

테스트 로그인은 화면에 채워진 그대로 (`user@demo.com` / 아무 비밀번호) 누르면 진입합니다.
모든 데이터는 `lib/utils/mock_data.dart` 에서 제공되므로 백엔드 없이도 즉시 실행됩니다.

---

## 프로젝트 구조

```
lib/
├─ main.dart                  # ProviderScope + 앱 진입
├─ app.dart                   # MaterialApp.router + go_router 설정
│
├─ theme/                     # 디자인 시스템
│  ├─ app_colors.dart         #   컬러 (사내 #1A3A7A, 카톡 옐로우 #FFEB33)
│  ├─ app_text.dart           #   타이포그래피
│  └─ app_theme.dart          #   ThemeData (라이트/다크)
│
├─ models/                    # 데이터 모델
│  ├─ user.dart               #   User + MemberType (tenant/erp/partner)
│  ├─ chat_room.dart          #   ChatRoom + RoomType
│  ├─ message.dart            #   Message + MessageType + Reaction
│  └─ note.dart               #   Note (쪽지)
│
├─ providers/                 # 상태 관리 (Riverpod)
│  ├─ auth_provider.dart      #   인증 상태
│  └─ chat_provider.dart      #   채팅방/메시지 상태
│
├─ utils/
│  ├─ avatar_gradient.dart    #   사용자 ID 기반 안정 그라디언트
│  ├─ date_format.dart        #   카톡식 시간 표기 (오후 2:30 / 어제)
│  └─ mock_data.dart          #   ★ 데모용 데이터 (백엔드 연동 시 제거)
│
├─ widgets/                   # 공용 위젯
│  ├─ avatar.dart             #   둥근사각형 아바타 + 온라인/이모지
│  ├─ tenant_badge.dart       #   사내/협업/파트너 배지
│  └─ filter_chips.dart       #   카테고리 필터 칩
│
└─ features/
   ├─ auth/login_screen.dart       # 로그인
   ├─ shell/main_shell.dart        # 4탭 BottomNavigation
   ├─ friends/                     # 친구 (주소록)
   │  ├─ friends_screen.dart
   │  └─ profile_sheet.dart        # 프로필 카드 BottomSheet
   ├─ chat/                        # 채팅
   │  ├─ chat_list_screen.dart     # 채팅 목록 (스와이프 액션)
   │  ├─ chat_room_screen.dart     # 채팅방 (메시지 + 입력 + 드로어)
   │  ├─ new_chat_sheet.dart       # 새 채팅 (1:1 / 그룹 / 파트너 초대)
   │  ├─ voice_call_screen.dart    # 음성통화
   │  ├─ video_call_screen.dart    # 영상통화 + PIP
   │  └─ widgets/
   │     ├─ message_bubble.dart    #  텍스트/파일/통화/시스템 버블
   │     ├─ input_bar.dart         #  메시지 입력바
   │     ├─ chat_drawer.dart       #  우측 슬라이드 드로어
   │     └─ message_action_sheet.dart  # 롱프레스 메뉴 + 리액션
   ├─ note/                        # 쪽지
   │  ├─ note_list_screen.dart     #   받은/보낸/예약 3탭
   │  └─ note_compose_screen.dart  #   작성 (수신자/제목/본문/옵션)
   └─ more/                        # 더보기
      ├─ more_screen.dart          #   프로필 카드 + 메뉴
      ├─ settings_screen.dart      #   환경설정
      ├─ notice_screen.dart        #   공지사항
      ├─ blocked_list_screen.dart  #   차단 목록
      └─ memo_screen.dart          #   메모 (카드 그리드 + #태그)
```

---

## 구현된 기능 (웹 → 모바일 매핑)

| 웹 기능                         | 모바일 구현                              | 위치                            |
|--------------------------------|------------------------------------------|---------------------------------|
| 좌측 사이드바 4탭              | 하단 BottomNavigation                    | `main_shell.dart`               |
| ≡ 드롭다운 헤더 메뉴           | 우측 슬라이드 Drawer                     | `chat_drawer.dart`              |
| Hover로 액션 표시              | LongPress + Haptic                       | `message_action_sheet.dart`     |
| 데스크탑 모달                  | Full-screen Page + BottomSheet           | 전체                            |
| 사내/ERP/파트너 색상 (3종)     | TenantBadge + roomTag                    | `tenant_badge.dart`             |
| 1:1 / 그룹 채팅                | ChatRoomScreen + RoomType                | `chat_room_screen.dart`         |
| 파일 / 이미지 / PDF 메시지     | FileAttachment + MessageBubble 분기      | `message_bubble.dart`           |
| 답장 / 리액션 / 고정 / 삭제    | MessageActionSheet                       | `message_action_sheet.dart`     |
| 채팅방 즐겨찾기 / 음소거       | Slidable + Drawer toggle                 | `chat_list_screen.dart`         |
| LiveKit 음성 / 영상 통화        | VoiceCallScreen / VideoCallScreen (mock) | `chat/voice_call_screen.dart`   |
| 통화 기록 (CallRecordBubble)   | MessageType.callRecord                   | `message_bubble.dart`           |
| 쪽지 (받은/보낸/예약/비밀)     | NoteListScreen + NoteComposeScreen       | `features/note/`                |
| 메모 (폴더 + #태그)            | MemoScreen (카드 그리드)                 | `memo_screen.dart`              |
| 환경설정 (프로필/보안/알림 등) | SettingsScreen 섹션 그룹                 | `settings_screen.dart`          |
| 공지사항                       | NoticeScreen 카테고리 필터               | `notice_screen.dart`            |
| 차단 목록                      | BlockedListScreen                        | `blocked_list_screen.dart`      |

---

## 백엔드 연동 가이드

현재는 mock 데이터만 사용합니다. 실제 서버 연동 시 다음 4지점만 교체하면 됩니다.

### 1) REST API → `lib/core/api/`

```dart
// 예시: lib/core/api/api_client.dart 신규 추가
final dio = Dio(BaseOptions(baseUrl: 'https://your-server/api'));

// auth_provider.dart 의 login() 안에서
final res = await dio.post('/auth/login', data: {'email': email, 'password': password});
state = AuthState(user: User.fromJson(res.data['user']), token: res.data['token']);
```

웹 버전의 `server.js` 엔드포인트(`/api/auth/login`, `/api/rooms`, `/api/messages` 등)를 그대로 사용 가능합니다.

### 2) WebSocket 실시간 메시지 → `lib/core/ws/`

```dart
// 예시
final channel = WebSocketChannel.connect(Uri.parse('wss://your-server/ws'));
channel.stream.listen((data) {
  final msg = Message.fromJson(jsonDecode(data));
  ref.read(messagesProvider(msg.roomId).notifier).receive(msg);
});
```

### 3) LiveKit 음성/영상 → `voice_call_screen.dart` / `video_call_screen.dart`

`livekit_client` 패키지 추가 후, mock UI 자리에 `Room.connect()` + `VideoTrackRenderer` 삽입.

```yaml
# pubspec.yaml
livekit_client: ^2.0.0
```

### 4) FCM 푸시 → `lib/main.dart`

웹 버전의 Service Worker push를 FCM/APNs로 교체. Firebase 프로젝트 등록 후
`firebase_messaging` 으로 토큰을 서버에 전송하면 백엔드에서 푸시 발송 가능.

---

## 다음 단계 권장

1. **Native 폴더 생성** — `flutter create --org com.yourcompany .` 실행해서 `android/`, `ios/` 골격 자동 생성
2. **Pretendard 폰트 적용** — `assets/fonts/Pretendard.ttf` 추가 후 `pubspec.yaml` 에 등록
3. **다크모드 토글 연동** — `app.dart` 의 `themeMode` 를 SharedPreferences 와 연결
4. **에러/로딩 상태 처리** — 현재는 단순 mock 이므로 실제 API 연동 시 `AsyncValue` 패턴 도입 권장
5. **테스트 작성** — `test/` 아래 widget/unit 테스트 추가

---

## 라이선스 / 크레딧

- 디자인: KakaoTalk 모바일 UX 패턴 + assetTalk 웹 컬러 시스템 계승
- 색상: 사내 `#1A3A7A`, 카톡 옐로우 `#FFEB33`, ERP 협업 `#0F766E`, 파트너 `#7C3AED`
- 폰트: Pretendard (권장)
