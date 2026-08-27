// lib/core/theme/app_colors.dart
// 디자인 토큰 — 시안 C (자산운용 네이비) 채택.
// 본인 메시지 진한 네이비, 채팅방 따뜻한 베이지 배경, 노란 액센트.

import 'package:flutter/material.dart';

class AppColors {
  AppColors._();

  // ── 프라이머리: 자산운용 네이비 ────────────────
  static const Color primary = Color(0xFF1E3A8A);      // 본인 메시지 / 헤더 바 / 강조
  static const Color primaryDark = Color(0xFF1E2D6B);
  static const Color primaryLight = Color(0xFF3B82F6);

  // ── 액센트: 노란 (답장 인용 좌측 바, 온라인 등) ─
  static const Color accent = Color(0xFFFDE68A);
  static const Color accentDark = Color(0xFF92400E);   // 노란 배경 위 텍스트

  // ── 시맨틱 ──────────────────────────────────
  static const Color success = Color(0xFF16A34A);      // 접속 중
  static const Color danger = Color(0xFFDC2626);       // 안 읽음 배지, 삭제, 통화 종료
  static const Color warning = Color(0xFFF59E0B);
  static const Color info = Color(0xFF2563EB);

  // ── 메신저 전용 — 채팅 방 ────────────────────
  /// 채팅방 본문 배경 — 따뜻한 베이지 (시안 C 시그니처)
  static const Color chatRoomBg = Color(0xFFF5F2EA);

  /// 본인 메시지 버블 배경
  static const Color bubbleMine = Color(0xFF1E3A8A);

  /// 본인 메시지 버블 텍스트
  static const Color bubbleMineText = Color(0xFFFFFFFF);

  /// 상대 메시지 버블 배경
  static const Color bubbleOther = Color(0xFFFFFFFF);

  /// 상대 메시지 버블 텍스트
  static const Color bubbleOtherText = Color(0xFF1C1917);

  /// 상대 메시지 버블 외곽선 (베이지 배경 위에 흰 버블 구분용)
  static const Color bubbleOtherBorder = Color(0xFFE7E5E4);

  /// 답장 인용 박스 — 상대 버블용 (흰 배경 + 네이비 좌측 바, 베이지 채팅방에서 명확)
  static const Color quoteBgOther = Color(0xFFFFFFFF);
  static const Color quoteBarOther = primary;
  static const Color quoteSenderOther = primary;

  /// 답장 인용 박스 — 본인 버블용 (반투명 흰 + 노란 좌측 바)
  static const Color quoteBgMine = Color(0x26FFFFFF);  // 15% 투명 흰
  static const Color quoteBarMine = accent;
  static const Color quoteSenderMine = accent;

  /// 시스템 메시지 (방 만들기, 1:1 요청 등)
  static const Color systemMsgBg = Color(0x141C1917);  // 8% 투명 어두운
  static const Color systemMsgText = Color(0xFF57534E);

  /// 날짜 구분선
  static const Color dateDividerBg = Color(0x1A1C1917); // 10% 투명 어두운
  static const Color dateDividerText = Color(0xFFFFFFFF);

  // ── 화면 배경 (방 목록 / 주소록 / 일반) ────────
  static const Color screenBg = Color(0xFFFFFFFF);
  static const Color screenSecondaryBg = Color(0xFFFAFAF8); // 섹션 헤더 등

  // ── 텍스트 — 따뜻한 톤 (Stone 팔레트) ────────
  static const Color textPrimary = Color(0xFF1C1917);
  static const Color textSecondary = Color(0xFF57534E);
  static const Color textTertiary = Color(0xFF78716C);
  static const Color textHint = Color(0xFFA8A29E);
  static const Color textMuted = Color(0xFF999999);

  // ── 보더 / 디바이더 ─────────────────────────
  static const Color borderLight = Color(0xFFEDE9DF);
  static const Color borderDefault = Color(0xFFE7E5E4);
  static const Color divider = Color(0xFFF4F1EA);

  // ── 입력 / 인풋 ─────────────────────────────
  static const Color inputBg = Color(0xFFFAF7F0);

  // ── 그레이 스케일 (호환성 — 기존 코드 참조용) ──
  static const Color gray50 = Color(0xFFFAFAF8);
  static const Color gray100 = Color(0xFFF4F1EA);
  static const Color gray200 = Color(0xFFE7E5E4);
  static const Color gray300 = Color(0xFFD6D3D1);
  static const Color gray400 = Color(0xFFA8A29E);
  static const Color gray500 = Color(0xFF78716C);
  static const Color gray600 = Color(0xFF57534E);
  static const Color gray700 = Color(0xFF44403C);
  static const Color gray800 = Color(0xFF292524);
  static const Color gray900 = Color(0xFF1C1917);

  // ── 다크 테마 ──────────────────────────────
  static const Color darkBg = Color(0xFF0F0E0C);
  static const Color darkSurface = Color(0xFF1C1917);
  static const Color darkCard = Color(0xFF292524);

  // ── 카테고리별 아바타 컬러 — 따뜻한 톤 6종 ────
  static const List<Color> avatarColors = [
    Color(0xFFE0D7C9),  // 베이지
    Color(0xFFCCDDE9),  // 라이트 블루
    Color(0xFFD4E4D8),  // 세이지 그린
    Color(0xFFEDDED5),  // 피치
    Color(0xFFE5DDF0),  // 라벤더
    Color(0xFFF0E0BD),  // 크림 옐로우
  ];

  /// 사용자 ID 또는 이름에서 결정적 아바타 배경 선택
  static Color avatarColorFor(String key) {
    if (key.isEmpty) return avatarColors[0];
    final hash = key.codeUnits.fold<int>(0, (sum, c) => sum + c);
    return avatarColors[hash % avatarColors.length];
  }

  /// 아바타 배경에 어울리는 진한 글자색 (같은 hash 라 짝 보장)
  static const List<Color> avatarTextColors = [
    Color(0xFF78572D),  // 베이지 → 다크 브라운
    Color(0xFF1E40AF),  // 블루 → 네이비
    Color(0xFF166534),  // 세이지 → 다크 그린
    Color(0xFF9A3412),  // 피치 → 러스트
    Color(0xFF6B21A8),  // 라벤더 → 보라
    Color(0xFF854D0E),  // 크림 → 머스타드
  ];

  static Color avatarTextColorFor(String key) {
    if (key.isEmpty) return avatarTextColors[0];
    final hash = key.codeUnits.fold<int>(0, (sum, c) => sum + c);
    return avatarTextColors[hash % avatarTextColors.length];
  }
}
