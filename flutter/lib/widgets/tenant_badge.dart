// 경로: lib/widgets/tenant_badge.dart
// 기능: 사내/협업/파트너 색상 배지

import 'package:flutter/material.dart';
import '../models/user.dart';
import '../theme/app_colors.dart';

class TenantBadge extends StatelessWidget {
  final MemberType type;
  final double fontSize;

  const TenantBadge({super.key, required this.type, this.fontSize = 9});

  @override
  Widget build(BuildContext context) {
    final (bg, fg) = switch (type) {
      MemberType.tenant  => (AppColors.tagTenantBg,  AppColors.tagTenant),
      MemberType.erp     => (AppColors.tagERPBg,     AppColors.tagERP),
      MemberType.partner => (AppColors.tagPartnerBg, AppColors.tagPartner),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(3),
      ),
      child: Text(
        type.label,
        style: TextStyle(
          fontSize: fontSize,
          fontWeight: FontWeight.w500,
          color: fg,
        ),
      ),
    );
  }
}
