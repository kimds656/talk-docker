// 경로: lib/features/chat/new_chat_sheet.dart
// 기능: 새 채팅 바텀시트 — 6개 항목 (기본 3개 + 부가 3개)
//   기본: 1:1 대화 / 그룹방 만들기 / 파트너 초대
//   부가: 공개방 찾기 / 부서 채팅 / QR로 추가

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../theme/app_colors.dart';

class NewChatSheet extends StatelessWidget {
  const NewChatSheet({super.key});

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      padding: EdgeInsets.only(
        top: 12, bottom: MediaQuery.of(context).padding.bottom + 16,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Handle
          Container(
            width: 36, height: 4,
            decoration: BoxDecoration(
              color: AppColors.border1,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(height: 12),
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: 20),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text('새 채팅',
                style: TextStyle(
                  fontSize: 13, fontWeight: FontWeight.w500, color: AppColors.text1,
                ),
              ),
            ),
          ),
          const SizedBox(height: 8),

          // ── 기본 ──
          _SheetRow(
            icon: Icons.chat_bubble_outline,
            iconBg: const Color(0x1F1A3A7A),
            iconColor: AppColors.primary,
            label: '1:1 대화',
            sub: '사내 동료와 즉시 대화',
            onTap: () {
              Navigator.pop(context);
              context.push('/new-chat/users/single');
            },
          ),
          _SheetRow(
            icon: Icons.groups_outlined,
            iconBg: const Color(0x1F0F766E),
            iconColor: AppColors.tagERP,
            label: '그룹방 만들기',
            sub: '사내 + ERP 협업 초대',
            onTap: () {
              Navigator.pop(context);
              context.push('/new-chat/users/group');
            },
          ),
          _SheetRow(
            icon: Icons.person_add_alt_1,
            iconBg: const Color(0x1F7C3AED),
            iconColor: AppColors.tagPartner,
            label: '파트너 초대',
            sub: '이메일 초대 링크 발송',
            onTap: () {
              Navigator.pop(context);
              _showPartnerInviteDialog(context);
            },
          ),

          const Padding(
            padding: EdgeInsets.fromLTRB(20, 14, 20, 4),
            child: Divider(height: 0.5, thickness: 0.5, color: AppColors.divider),
          ),
          const Padding(
            padding: EdgeInsets.fromLTRB(20, 6, 20, 0),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text('더보기',
                style: TextStyle(
                  fontSize: 11, fontWeight: FontWeight.w500,
                  color: AppColors.text3, letterSpacing: 0.3,
                ),
              ),
            ),
          ),
          const SizedBox(height: 4),

          // ── 부가 ──
          _SheetRow(
            icon: Icons.public,
            iconBg: const Color(0x1F1D4ED8),
            iconColor: AppColors.accentBlue,
            label: '공개방 찾기',
            sub: '사내 공식 채널 / 동호회',
            onTap: () {
              Navigator.pop(context);
              context.push('/new-chat/public-channels');
            },
          ),
          _SheetRow(
            icon: Icons.business_center_outlined,
            iconBg: const Color(0x1FA32D2D),
            iconColor: AppColors.danger,
            label: '부서 채팅',
            sub: '내 부서 자동 입장',
            onTap: () {
              Navigator.pop(context);
              _toast(context, '영업팀 채팅방으로 입장합니다');
              // TODO: 사용자 부서 기반으로 채팅방 검색·생성·입장
            },
          ),
          _SheetRow(
            icon: Icons.qr_code_scanner,
            iconBg: const Color(0x1F854F0B),
            iconColor: AppColors.warning,
            label: 'QR 코드로 추가',
            sub: '명함 / 출력된 QR 스캔',
            onTap: () {
              Navigator.pop(context);
              _toast(context, 'QR 스캔 — 준비 중');
            },
          ),
        ],
      ),
    );
  }

  static void _toast(BuildContext context, String msg) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg, style: const TextStyle(fontSize: 13)),
        behavior: SnackBarBehavior.floating,
        duration: const Duration(seconds: 2),
      ),
    );
  }

  // 파트너 초대 — 이메일 입력 다이얼로그
  static void _showPartnerInviteDialog(BuildContext context) {
    final ctrl = TextEditingController();
    showDialog<void>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('파트너 초대', style: TextStyle(fontSize: 15)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              '초대할 파트너의 이메일을 입력하세요.\n초대 링크가 발송됩니다.',
              style: TextStyle(fontSize: 12, color: AppColors.text2, height: 1.4),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: ctrl,
              autofocus: true,
              keyboardType: TextInputType.emailAddress,
              decoration: const InputDecoration(
                hintText: 'partner@company.com',
                isDense: true,
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('취소'),
          ),
          TextButton(
            onPressed: () {
              final email = ctrl.text.trim();
              Navigator.pop(context);
              if (email.isEmpty || !email.contains('@')) {
                _toast(context, '유효한 이메일을 입력하세요');
              } else {
                _toast(context, '$email 로 초대 링크를 발송했습니다');
                // TODO: partnerAPI.invite(email)
              }
            },
            child: const Text('초대'),
          ),
        ],
      ),
    );
  }
}

class _SheetRow extends StatelessWidget {
  final IconData icon;
  final Color iconBg;
  final Color iconColor;
  final String label;
  final String sub;
  final VoidCallback onTap;

  const _SheetRow({
    required this.icon, required this.iconBg, required this.iconColor,
    required this.label, required this.sub, required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
        child: Row(
          children: [
            Container(
              width: 36, height: 36,
              decoration: BoxDecoration(
                color: iconBg,
                borderRadius: BorderRadius.circular(10),
              ),
              alignment: Alignment.center,
              child: Icon(icon, color: iconColor, size: 18),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(label,
                    style: const TextStyle(
                      fontSize: 14, fontWeight: FontWeight.w500, color: AppColors.text1,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(sub,
                    style: const TextStyle(fontSize: 11, color: AppColors.text3),
                  ),
                ],
              ),
            ),
            const Icon(Icons.chevron_right, size: 16, color: AppColors.text3),
          ],
        ),
      ),
    );
  }
}
