// 경로: lib/features/friends/profile_sheet.dart
// 기능: 프로필 카드 — 어디서든 호출되는 공용 BottomSheet
//   변경:
//     - StatelessWidget → ConsumerWidget (ref 사용 위함)
//     - '1:1 대화' / '통화' 버튼이 hardcode 'r2' 대신
//       roomsProvider.startDirect(user) 로 진짜 1:1 방을 시작 후
//       서버가 반환한 진짜 UUID 로 navigate

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../models/user.dart';
import '../../providers/chat_provider.dart';
import '../../utils/avatar_gradient.dart';
import '../../widgets/tenant_badge.dart';

class ProfileSheet extends ConsumerWidget {
  final User user;
  const ProfileSheet({super.key, required this.user});

  /// 1:1 방을 서버에서 만들거나 가져온 후 화면 이동
  /// - 성공: /chat/{진짜UUID} 또는 /call/voice/{진짜UUID}
  /// - 실패 (요청 대기 / 거절 / 차단): SnackBar 안내
  Future<void> _enterDirect(
    BuildContext context,
    WidgetRef ref, {
    required bool callMode,
  }) async {
    final notifier = ref.read(roomsProvider.notifier);
    final messenger = ScaffoldMessenger.of(context);

    // BottomSheet 먼저 닫기
    Navigator.pop(context);

    try {
      final room = await notifier.startDirect(user);
      if (room == null) {
        messenger.showSnackBar(
          const SnackBar(
            content: Text(
              '1:1 대화를 시작할 수 없습니다',
              style: TextStyle(fontSize: 13),
            ),
            behavior: SnackBarBehavior.floating,
          ),
        );
        return;
      }
      if (!context.mounted) return;
      final path = callMode
        ? '/call/voice/${room.id}'
        : '/chat/${room.id}';
      await context.push(path);
    } catch (e) {
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            '대화 시작 실패: $e',
            style: const TextStyle(fontSize: 13),
          ),
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Padding(
      padding: const EdgeInsets.all(20),
      child: Container(
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // 그라디언트 헤더
            Container(
              height: 90,
              decoration: BoxDecoration(gradient: avatarGradientFor(user.id)),
              child: Stack(
                clipBehavior: Clip.none,
                children: [
                  Positioned(
                    right: 8, top: 8,
                    child: IconButton(
                      icon: const Icon(Icons.close, color: Colors.white, size: 20),
                      onPressed: () => Navigator.pop(context),
                    ),
                  ),
                  Positioned(
                    left: 0, right: 0, bottom: -30,
                    child: Center(
                      child: Container(
                        width: 70, height: 70,
                        decoration: BoxDecoration(
                          gradient: avatarGradientFor(user.id),
                          borderRadius: BorderRadius.circular(35),
                          border: Border.all(color: Colors.white, width: 3),
                        ),
                        alignment: Alignment.center,
                        child: Text(
                          initialOf(user.username),
                          style: const TextStyle(
                            color: Colors.white, fontSize: 26, fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 38),
            // 이름 + 태그
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 18),
              child: Column(
                children: [
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(user.username,
                        style: const TextStyle(
                          fontSize: 16, fontWeight: FontWeight.w500, color: AppColors.text1,
                        ),
                      ),
                      const SizedBox(width: 6),
                      TenantBadge(type: user.memberType, fontSize: 10),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(user.tenantName ?? '',
                    style: const TextStyle(fontSize: 12, color: AppColors.text2),
                  ),
                  if (user.online) ...[
                    const SizedBox(height: 4),
                    const Text('● 온라인',
                      style: TextStyle(fontSize: 11, color: AppColors.success),
                    ),
                  ],
                  if (user.statusMessage != null) ...[
                    const SizedBox(height: 12),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                      decoration: BoxDecoration(
                        color: AppColors.bgTertiary,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        '${user.statusEmoji ?? ''} ${user.statusMessage}',
                        style: const TextStyle(fontSize: 11, color: AppColors.text2),
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 18),
            // 액션 3개
            Container(
              decoration: const BoxDecoration(
                border: Border(top: BorderSide(color: AppColors.divider, width: 0.5)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: _ProfileAction(
                      icon: Icons.chat_bubble_outline, label: '1:1 대화',
                      primary: true,
                      onTap: () => _enterDirect(context, ref, callMode: false),
                    ),
                  ),
                  Container(width: 0.5, height: 50, color: AppColors.divider),
                  Expanded(
                    child: _ProfileAction(
                      icon: Icons.mail_outline, label: '쪽지',
                      onTap: () {
                        Navigator.pop(context);
                        context.push('/note/compose');
                      },
                    ),
                  ),
                  Container(width: 0.5, height: 50, color: AppColors.divider),
                  Expanded(
                    child: _ProfileAction(
                      icon: Icons.phone_outlined, label: '통화',
                      onTap: () => _enterDirect(context, ref, callMode: true),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ProfileAction extends StatelessWidget {
  final IconData icon;
  final String label;
  final bool primary;
  final VoidCallback onTap;

  const _ProfileAction({
    required this.icon, required this.label,
    required this.onTap, this.primary = false,
  });

  @override
  Widget build(BuildContext context) {
    final color = primary ? AppColors.primary : AppColors.text2;
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 14),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, color: color, size: 18),
            const SizedBox(height: 2),
            Text(
              label,
              style: TextStyle(
                color: color, fontSize: 11,
                fontWeight: primary ? FontWeight.w500 : FontWeight.normal,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
