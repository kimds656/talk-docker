// 경로: lib/core/utils/app_logger.dart
// 기능: 단순 로거 — 외부 패키지 의존 없음
//   디버그 모드에서만 print 로 출력 (프로덕션 빌드에서 자동 제거됨)
//   기존에 logger 패키지를 사용했었지만 의존성 추가 없이 동작하도록 단순화

// ignore_for_file: avoid_print

import 'package:flutter/foundation.dart';

class AppLogger {
  AppLogger._();

  static const String _tag = '[assetTalk]';

  static void d(String message) {
    if (kDebugMode) print('$_tag DEBUG: $message');
  }

  static void i(String message) {
    if (kDebugMode) print('$_tag INFO : $message');
  }

  static void w(String message) {
    if (kDebugMode) print('$_tag WARN : $message');
  }

  static void e(String message, [Object? error, StackTrace? stackTrace]) {
    if (kDebugMode) {
      print('$_tag ERROR: $message');
      if (error != null) print('$_tag        → $error');
      if (stackTrace != null) print('$_tag        $stackTrace');
    }
  }

  /// 호환 alias — `logger` 패키지의 `Logger().v` 사용처가 있다면 매핑
  static void v(String message) => d(message);

  /// 호환 alias — fatal
  static void f(String message, [Object? error, StackTrace? stackTrace]) =>
      e(message, error, stackTrace);
}
