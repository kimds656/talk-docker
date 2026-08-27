// 경로: lib/theme/app_text.dart
// 기능: 타이포그래피 — 한글 가독성 최우선

import 'package:flutter/material.dart';
import 'app_colors.dart';

class AppText {
  AppText._();

  // ── Title ──
  static const TextStyle headerTitle = TextStyle(
    fontSize: 18, fontWeight: FontWeight.w500, color: AppColors.text1,
  );

  static const TextStyle sectionTitle = TextStyle(
    fontSize: 11, fontWeight: FontWeight.w500, color: AppColors.text3,
    letterSpacing: 0.4,
  );

  static const TextStyle itemTitle = TextStyle(
    fontSize: 14, fontWeight: FontWeight.w500, color: AppColors.text1,
  );

  // ── Body ──
  static const TextStyle itemSub = TextStyle(
    fontSize: 12, color: AppColors.text3,
  );

  static const TextStyle messageBody = TextStyle(
    fontSize: 13.5, height: 1.4, color: AppColors.text1,
  );

  static const TextStyle messageMeta = TextStyle(
    fontSize: 10, color: AppColors.text3,
  );

  static const TextStyle messageTime = TextStyle(
    fontSize: 11, color: AppColors.text3,
  );

  // ── Compact ──
  static const TextStyle badge = TextStyle(
    fontSize: 9, fontWeight: FontWeight.w500,
  );

  static const TextStyle filterChip = TextStyle(
    fontSize: 12,
  );

  // ── Tab bar ──
  static const TextStyle tabbarLabel = TextStyle(
    fontSize: 10, fontWeight: FontWeight.w400,
  );
  static const TextStyle tabbarLabelActive = TextStyle(
    fontSize: 10, fontWeight: FontWeight.w500,
  );
}
