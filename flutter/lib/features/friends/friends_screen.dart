// 경로: lib/features/friends/friends_screen.dart
// 기능: 친구 (주소록) 탭 — 4 카테고리 + 회사명 그룹핑 + 프로필 시트 + 검색

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/user.dart';
import '../../providers/chat_provider.dart';
import '../../widgets/avatar.dart';
import '../../widgets/tenant_badge.dart';
import '../../widgets/filter_chips.dart';
import 'profile_sheet.dart';

class FriendsScreen extends ConsumerStatefulWidget {
  const FriendsScreen({super.key});

  @override
  ConsumerState<FriendsScreen> createState() => _FriendsScreenState();
}

class _FriendsScreenState extends ConsumerState<FriendsScreen> {
  String _category = 'all'; // all / tenant / erp / partner

  @override
  Widget build(BuildContext context) {
    final all = ref.watch(usersProvider);

    final tenant  = all.where((u) => u.memberType == MemberType.tenant).toList();
    final erp     = all.where((u) => u.memberType == MemberType.erp).toList();
    final partner = all.where((u) => u.memberType == MemberType.partner).toList();

    final List<User> list = switch (_category) {
      'tenant'  => tenant,
      'erp'     => erp,
      'partner' => partner,
      _         => all,
    };

    // 회사명별 그룹핑
    final groups = <String, List<User>>{};
    for (final u in list) {
      groups.putIfAbsent(u.tenantName ?? '기타', () => []).add(u);
    }

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        title: const Text('친구', style: AppText.headerTitle),
        actions: [
          IconButton(
            onPressed: () => context.push('/search/friends'),
            icon: const Icon(Icons.search, size: 22),
          ),
          IconButton(onPressed: () {}, icon: const Icon(Icons.person_add_alt_1, size: 22)),
          const SizedBox(width: 4),
        ],
      ),
      body: Column(
        children: [
          FilterChipsBar(
            items: [
              (key: 'all',     label: '전체',   count: all.length),
              (key: 'tenant',  label: '사내',   count: tenant.length),
              (key: 'erp',     label: '협업',   count: erp.length),
              (key: 'partner', label: '파트너', count: partner.length),
            ],
            activeKey: _category,
            onSelect: (k) => setState(() => _category = k),
          ),
          Expanded(
            child: list.isEmpty
              ? _buildEmpty()
              : ListView(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  children: [
                    for (final entry in groups.entries) ...[
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 12, 16, 6),
                        child: Text(
                          '${entry.key}  ${entry.value.length}',
                          style: AppText.sectionTitle,
                        ),
                      ),
                      for (final u in entry.value)
                        _FriendTile(user: u, onTap: () => _showProfile(u)),
                    ],
                    const SizedBox(height: 24),
                  ],
                ),
          ),
        ],
      ),
    );
  }

  Widget _buildEmpty() => const Center(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(Icons.people_outline, size: 48, color: AppColors.text3),
        SizedBox(height: 12),
        Text(
          '해당 카테고리에 친구가 없습니다',
          style: TextStyle(color: AppColors.text3, fontSize: 13),
        ),
      ],
    ),
  );

  void _showProfile(User user) {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => ProfileSheet(user: user),
    );
  }
}

class _FriendTile extends StatelessWidget {
  final User user;
  final VoidCallback onTap;

  const _FriendTile({required this.user, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        child: Row(
          children: [
            Avatar(
              userId: user.id,
              name: user.username,
              online: user.online,
              size: 44,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(user.username,
                          style: AppText.itemTitle,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const SizedBox(width: 6),
                      TenantBadge(type: user.memberType),
                    ],
                  ),
                  const SizedBox(height: 2),
                  Text(
                    user.department != null
                      ? '${user.tenantName ?? ''} · ${user.department}'
                      : (user.tenantName ?? ''),
                    style: AppText.itemSub,
                    overflow: TextOverflow.ellipsis,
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
