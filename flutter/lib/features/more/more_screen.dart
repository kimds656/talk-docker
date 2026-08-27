// 경로: lib/features/more/more_screen.dart
// 기능: 더보기 탭 — 프로필 카드 + 메뉴 (실제 데이터 + 안 읽은 카운트 뱃지)

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../providers/auth_provider.dart';
import '../../widgets/avatar.dart';
import '../../widgets/tenant_badge.dart';
import '../notes/state/notes_state.dart';
import '../notices/state/notices_state.dart';
import '../notifications/state/notifications_state.dart';

class MoreScreen extends ConsumerWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(authProvider).user;
    final notesUnread = ref.watch(notesProvider).unreadCount;
    final noticesUnread = ref.watch(noticesProvider).unreadCount;
    final notifUnread = ref.watch(notificationsProvider).unread;

    return Scaffold(
      backgroundColor: AppColors.bgSecondary,
      appBar: AppBar(
        backgroundColor: Colors.white,
        title: const Text('더보기', style: AppText.headerTitle),
        actions: [
          // 알림 — unread 뱃지
          Stack(
            children: [
              IconButton(
                icon: const Icon(Icons.notifications_outlined, size: 22),
                onPressed: () => context.push('/notifications'),
              ),
              if (notifUnread > 0)
                Positioned(
                  right: 8, top: 8,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                    decoration: const BoxDecoration(
                      color: AppColors.danger, shape: BoxShape.circle,
                    ),
                    constraints: const BoxConstraints(minWidth: 14, minHeight: 14),
                    child: Text('$notifUnread',
                      style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w500),
                      textAlign: TextAlign.center,
                    ),
                  ),
                ),
            ],
          ),
          IconButton(
            icon: const Icon(Icons.settings_outlined, size: 22),
            onPressed: () => context.push('/settings'),
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.only(bottom: 32),
        children: [
          InkWell(
            onTap: () => context.push('/profile/edit'),
            child: Container(
              color: Colors.white,
              padding: const EdgeInsets.all(16),
              child: Row(
                children: [
                  Avatar(
                    userId: user?.id ?? 'me',
                    name: user?.username ?? '?',
                    avatarBase64: user?.avatarBase64,
                    statusEmoji: user?.statusEmoji,
                    size: 56,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Text(user?.username ?? '',
                              style: const TextStyle(
                                fontSize: 16, fontWeight: FontWeight.w500, color: AppColors.text1,
                              ),
                            ),
                            const SizedBox(width: 6),
                            if (user != null) TenantBadge(type: user.memberType),
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(user?.tenantName ?? user?.email ?? '',
                          style: const TextStyle(fontSize: 11, color: AppColors.text3),
                        ),
                        if (user?.statusMessage != null && user!.statusMessage!.isNotEmpty) ...[
                          const SizedBox(height: 6),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                            decoration: BoxDecoration(
                              color: AppColors.bgTertiary,
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Text(
                              '${user.statusEmoji ?? ''} ${user.statusMessage}'.trim(),
                              style: const TextStyle(fontSize: 10, color: AppColors.text2),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const Icon(Icons.chevron_right, size: 20, color: AppColors.text3),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),

          _MenuGroup(
            items: [
              _MenuItem(
                icon: Icons.note_alt_outlined, label: '메모',
                onTap: () => context.push('/memo'),
              ),
              _MenuItem(
                icon: Icons.campaign_outlined, label: '공지사항',
                badge: noticesUnread > 0 ? '$noticesUnread' : null,
                onTap: () => context.push('/notice'),
              ),
              _MenuItem(
                icon: Icons.mail_outline, label: '쪽지',
                badge: notesUnread > 0 ? '$notesUnread' : null,
                onTap: () => context.push('/notes'),
              ),
              _MenuItem(
                icon: Icons.notifications_outlined, label: '알림',
                badge: notifUnread > 0 ? '$notifUnread' : null,
                onTap: () => context.push('/notifications'),
              ),
              _MenuItem(
                icon: Icons.search, label: '통합 검색',
                onTap: () => context.push('/search/all'),
              ),
            ],
          ),

          _MenuGroup(
            items: [
              _MenuItem(
                icon: Icons.tune, label: '환경설정',
                onTap: () => context.push('/settings'),
              ),
              _MenuItem(
                icon: Icons.shield_outlined, label: '차단 목록',
                onTap: () => context.push('/blocked'),
              ),
              _MenuItem(
                icon: Icons.help_outline, label: '도움말',
                onTap: () {},
              ),
              _MenuItem(
                icon: Icons.info_outline, label: '버전 정보', trailing: 'v1.0.0',
                onTap: () {},
              ),
            ],
          ),

          _MenuGroup(
            items: [
              _MenuItem(
                icon: Icons.logout, label: '로그아웃', danger: true,
                onTap: () async {
                  final ok = await showDialog<bool>(
                    context: context,
                    builder: (_) => AlertDialog(
                      title: const Text('로그아웃'),
                      content: const Text('로그아웃 하시겠습니까?'),
                      actions: [
                        TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('취소')),
                        TextButton(
                          onPressed: () => Navigator.pop(context, true),
                          style: TextButton.styleFrom(foregroundColor: AppColors.danger),
                          child: const Text('로그아웃'),
                        ),
                      ],
                    ),
                  );
                  if (ok == true && context.mounted) {
                    await ref.read(authProvider.notifier).logout();
                  }
                },
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _MenuGroup extends StatelessWidget {
  final List<_MenuItem> items;
  const _MenuGroup({required this.items});

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      color: Colors.white,
      child: Column(
        children: [
          for (int i = 0; i < items.length; i++) ...[
            items[i],
            if (i < items.length - 1)
              const Divider(
                height: 0.5, thickness: 0.5, color: AppColors.divider,
                indent: 50, endIndent: 16,
              ),
          ],
        ],
      ),
    );
  }
}

class _MenuItem extends StatelessWidget {
  final IconData icon;
  final String label;
  final String? badge;
  final String? trailing;
  final bool danger;
  final VoidCallback onTap;

  const _MenuItem({
    required this.icon, required this.label, required this.onTap,
    this.badge, this.trailing, this.danger = false,
  });

  @override
  Widget build(BuildContext context) {
    final color = danger ? AppColors.danger : AppColors.text1;
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
        child: Row(
          children: [
            Icon(icon, size: 20, color: danger ? AppColors.danger : AppColors.text2),
            const SizedBox(width: 14),
            Expanded(
              child: Text(label,
                style: TextStyle(
                  fontSize: 14, color: color,
                  fontWeight: danger ? FontWeight.w500 : FontWeight.normal,
                ),
              ),
            ),
            if (badge != null) Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
              decoration: BoxDecoration(
                color: AppColors.danger,
                borderRadius: BorderRadius.circular(8),
              ),
              child: Text(badge!,
                style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w500),
              ),
            ),
            if (trailing != null) Text(trailing!,
              style: const TextStyle(fontSize: 12, color: AppColors.text3),
            ),
            if (!danger) const Padding(
              padding: EdgeInsets.only(left: 6),
              child: Icon(Icons.chevron_right, size: 18, color: AppColors.text3),
            ),
          ],
        ),
      ),
    );
  }
}
