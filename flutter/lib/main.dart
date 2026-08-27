// 경로: lib/main.dart
// 기능: 앱 진입점 — Riverpod ProviderScope + 한국어 로케일 + 부트스트랩
//   1. 한국어 로케일 초기화
//   2. authBootstrap (401 핸들러 등록)
//   3. tryAutoLogin (저장된 토큰으로 자동 로그인 시도) → 토큰 OK 시 WS 연결까지

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'app.dart';
import 'providers/auth_provider.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  await initializeDateFormatting('ko_KR', null);

  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: Brightness.dark,
    ),
  );

  // ProviderContainer 를 미리 만들어 부트스트랩 (Auto-login 등) 진행
  final container = ProviderContainer();

  // 401 핸들러 등록
  container.read(authBootstrapProvider);

  // 자동 로그인 시도 (토큰이 있으면 currentUser 복원 + WS 연결)
  await container.read(authProvider.notifier).tryAutoLogin();

  runApp(
    UncontrolledProviderScope(
      container: container,
      child: const AssetTalkApp(),
    ),
  );
}
