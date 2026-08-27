// 경로: lib/theme/app_colors.dart
// 기능: 컬러 팔레트 — 웹 버전 100% 계승 + 다크모드 확장

import 'package:flutter/material.dart';

class AppColors {
  AppColors._();

  // ── Primary ──
  static const Color primary       = Color(0xFF1A3A7A);
  static const Color primaryDark   = Color(0xFF0C2456);
  static const Color primaryLight  = Color(0xFFE6F1FB);

  // ── Brand Accent ──
  static const Color accent        = Color(0xFFFFEB33);
  static const Color accentBlue    = Color(0xFF1D4ED8);

  // ── Background ──
  static const Color bgPrimary     = Color(0xFFFFFFFF);
  static const Color bgSecondary   = Color(0xFFF1F3F5);
  static const Color bgTertiary    = Color(0xFFF0F4FA);
  static const Color bgChat        = Color(0xFFB1C4D6);

  // ── Text ──
  static const Color text1         = Color(0xFF1A2A3A);
  static const Color text2         = Color(0xFF5A7A9A);
  static const Color text3         = Color(0xFF88A4C4);

  // ── Border ──
  static const Color border1       = Color(0xFFD0DAEA);
  static const Color border2       = Color(0xFFE8EDF4);
  static const Color divider       = Color(0xFFF0F2F5);

  // ── Tenant Tags (멀티테넌트 색상 코딩) ──
  static const Color tagTenant     = Color(0xFF1A3A7A);
  static const Color tagTenantBg   = Color(0x291A3A7A);
  static const Color tagERP        = Color(0xFF0F766E);
  static const Color tagERPBg      = Color(0x290F766E);
  static const Color tagPartner    = Color(0xFF7C3AED);
  static const Color tagPartnerBg  = Color(0x297C3AED);

  // ── Semantic ──
  static const Color danger        = Color(0xFFA32D2D);
  static const Color dangerBg      = Color(0xFFFCEBEB);
  static const Color success       = Color(0xFF3EB87A);
  static const Color warning       = Color(0xFF854F0B);
  static const Color warningBg     = Color(0xFFFEF9E6);

  // ── Chat Bubbles ──
  static const Color bubbleOther   = Color(0xFFFFFFFF);
  static const Color bubbleMine    = Color(0xFFFFEB33);
  static const Color bubbleCall    = Color(0xFF1A3A7A);

  // ── Dark Mode ──
  static const Color darkBg        = Color(0xFF1A1F2E);
  static const Color darkSurface   = Color(0xFF252B3D);
  static const Color darkText1     = Color(0xFFE2E8F4);
  static const Color darkText2     = Color(0xFF8AA0BC);
  static const Color darkBorder    = Color(0xFF3A4257);
}
