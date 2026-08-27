// 경로: lib/features/more/blocked_list_screen.dart
// 기능: 차단 목록 — 사용자 차단 해제

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/user.dart';
import '../../widgets/avatar.dart';

class BlockedListScreen extends ConsumerStatefulWidget {
  const BlockedListScreen({super.key});

  @override
  ConsumerState<BlockedListScreen> createState() => _BlockedListScreenState();
}

class _BlockedListScreenState extends ConsumerState<BlockedListScreen> {
  // mock — 실제로는 별도 provider에서 관리
  final List<User> _blocked = [
    const User(
      id: 'b1', username: '차단된사용자1', email: 'b1@demo.com',
      tenantName: '외부 파트너', memberType: MemberType.partner,
    ),
  ];

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new, size: 20),
          onPressed: () => context.pop(),
        ),
        title: const Text('차단 목록', style: AppText.headerTitle),
      ),
      body: _blocked.isEmpty
        ? const _EmptyState()
        : ListView.separated(
            itemCount: _blocked.length,
            separatorBuilder: (_, __) => const Divider(
              height: 0.5, thickness: 0.5,
              color: AppColors.divider, indent: 70,
            ),
            itemBuilder: (_, i) {
              final u = _blocked[i];
              return ListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                leading: Avatar(userId: u.id, name: u.username, size: 40),
                title: Text(u.username, style: AppText.itemTitle),
                subtitle: Text(u.tenantName ?? '', style: AppText.itemSub),
                trailing: OutlinedButton(
                  onPressed: () => _confirmUnblock(u),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: AppColors.primary,
                    side: const BorderSide(color: AppColors.border1),
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)),
                  ),
                  child: const Text('해제', style: TextStyle(fontSize: 12)),
                ),
              );
            },
          ),
    );
  }

  Future<void> _confirmUnblock(User u) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('차단 해제'),
        content: Text('${u.username} 님의 차단을 해제하시겠습니까?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('취소')),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('해제'),
          ),
        ],
      ),
    );
    if (ok == true) setState(() => _blocked.remove(u));
  }
}

class _EmptyState extends StatelessWidget {
  const _EmptyState();

  @override
  Widget build(BuildContext context) => const Center(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(Icons.shield_outlined, size: 48, color: AppColors.text3),
        SizedBox(height: 12),
        Text('차단한 사용자가 없습니다',
          style: TextStyle(color: AppColors.text3, fontSize: 13),
        ),
      ],
    ),
  );
}
