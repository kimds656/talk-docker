// 경로: lib/utils/date_format.dart
// 기능: 카카오톡 방식 시간 포맷터

import 'package:intl/intl.dart';

class AppDate {
  AppDate._();

  /// 채팅 목록 시간 표시: "오후 2:30" / "어제" / "5/3" / "2024.12.01"
  static String chatListTime(DateTime t) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final target = DateTime(t.year, t.month, t.day);
    final diffDays = today.difference(target).inDays;

    if (diffDays == 0) {
      return DateFormat('a h:mm', 'ko').format(t);
    }
    if (diffDays == 1) return '어제';
    if (diffDays < 7) return '$diffDays일 전';
    if (t.year == now.year) {
      return DateFormat('M월 d일').format(t);
    }
    return DateFormat('yyyy.MM.dd').format(t);
  }

  /// 메시지 버블 시간: "오전 9:38"
  static String messageTime(DateTime t) =>
      DateFormat('a h:mm', 'ko').format(t);

  /// 날짜 구분자: "2026년 5월 6일 수요일"
  static String dateSeparator(DateTime t) =>
      DateFormat('yyyy년 M월 d일 EEEE', 'ko').format(t);

  /// 쪽지 시간: 항상 풀포맷
  static String noteTime(DateTime t) =>
      DateFormat('yyyy.MM.dd HH:mm').format(t);

  /// 통화 길이 (초 → "00:48" / "01:23:45")
  static String callDuration(int sec) {
    final h = sec ~/ 3600;
    final m = (sec % 3600) ~/ 60;
    final s = sec % 60;
    final mm = m.toString().padLeft(2, '0');
    final ss = s.toString().padLeft(2, '0');
    return h > 0 ? '$h:$mm:$ss' : '$mm:$ss';
  }
}
