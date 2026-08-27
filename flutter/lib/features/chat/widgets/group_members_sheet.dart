// 경로: lib/features/chat/widgets/group_members_sheet.dart
// 기능: 그룹 채팅방 멤버 현황 BottomSheet
//   섹션: ONLINE / OFFLINE / 초대중
//   우상단 [+] → /new-chat/users/addMembers?roomId=<roomId>  (다이얼로그 스킵)

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../theme/app_colors.dart';
import '../../../theme/app_text.dart';
import '../../../models/chat_room.dart';
import '../../../models/user.dart';
import '../../../providers/auth_provider.dart';
import '../../../utils/mock_data.dart';
import '../../../widgets/avatar.dart';
import '../../../widgets/tenant_badge.dart';

class GroupMembersSheet extends ConsumerWidget {
  final ChatRoom room;
  const GroupMembersSheet({super.key, required this.room});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(authProvider).user;

    final members = room.memberIds.map((id) {
      if (id == 'me' && me != null) return me;
      return MockData.userById(id);
    }).toList();

    final invited = room.type == RoomType.group
      ? <User>[
          MockData.userById('u5'),
          MockData.userById('u6'),
        ]
      : <User>[];

    final online = members.where((u) => u.online || u.id == 'me').toList();
    final offline = members.where((u) => !u.online && u.id != 'me').toList();

    return DraggableScrollableSheet(
      initialChildSize: 0.7,
      maxChildSize: 0.92,
      minChildSize: 0.4,
      expand: false,
      builder: (_, scroll) => Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
        ),
        child: Column(
          children: [
            const SizedBox(height: 8),
            Container(
              width: 36, height: 4,
              decoration: BoxDecoration(
                color: AppColors.border1, borderRadius: BorderRadius.circular(2),
              ),
            ),
            const SizedBox(height: 8),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 12, 4),
              child: Row(
                children: [
                  const Icon(Icons.people, size: 18, color: AppColors.text1),
                  const SizedBox(width: 6),
                  Text('${members.length}',
                    style: const TextStyle(
                      fontSize: 14, fontWeight: FontWeight.w500, color: AppColors.text1,
                    ),
                  ),
                  const Spacer(),
                  IconButton(
                    icon: const Icon(Icons.person_add_alt_1, size: 20),
                    color: AppColors.primary,
                    tooltip: '멤버 추가',
                    onPressed: () {
                      Navigator.pop(context);
                      // 다이얼로그 스킵 — 기존 그룹방에 직접 추가
                      context.push('/new-chat/users/addMembers?roomId=${room.id}');
                    },
                  ),
                ],
              ),
            ),
            const Divider(height: 0.5, thickness: 0.5, color: AppColors.divider),
            Expanded(
              child: ListView(
                controller: scroll,
                padding: const EdgeInsets.symmetric(vertical: 8),
                children: [
                  if (online.isNotEmpty) ...[
                    _sectionHeader('ONLINE', online.length, AppColors.success),
                    for (final u in online)
                      _MemberTile(user: u, isMe: u.id == 'me', host: room.memberIds.first == u.id),
                  ],
                  if (offline.isNotEmpty) ...[
                    _sectionHeader('OFFLINE', offline.length, AppColors.text3),
                    for (final u in offline)
                      _MemberTile(user: u, host: room.memberIds.first == u.id),
                  ],
                  if (invited.isNotEmpty) ...[
                    _sectionHeader('초대중', invited.length, AppColors.warning),
                    for (final u in invited)
                      _MemberTile(user: u, invited: true),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _sectionHeader(String label, int count, Color color) => Padding(
    padding: const EdgeInsets.fromLTRB(20, 12, 20, 6),
    child: Row(
      children: [
        Text(label,
          style: TextStyle(
            fontSize: 10, fontWeight: FontWeight.w600,
            color: color, letterSpacing: 0.6,
          ),
        ),
        const SizedBox(width: 6),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
          decoration: BoxDecoration(
            color: color.withValues(alpha: 0.12),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Text('$count명',
            style: TextStyle(fontSize: 9, fontWeight: FontWeight.w500, color: color),
          ),
        ),
      ],
    ),
  );
}

class _MemberTile extends StatelessWidget {
  final User user;
  final bool isMe;
  final bool host;
  final bool invited;

  const _MemberTile({
    required this.user,
    this.isMe = false,
    this.host = false,
    this.invited = false,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
      child: Row(
        children: [
          Avatar(
            userId: user.id,
            name: user.username,
            online: user.online || isMe,
            avatarBase64: user.avatarBase64,
            size: 38,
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
                    if (host) ...[
                      const SizedBox(width: 5),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                        decoration: BoxDecoration(
                          color: AppColors.primary.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(3),
                        ),
                        child: const Text('방장',
                          style: TextStyle(
                            fontSize: 9, fontWeight: FontWeight.w500, color: AppColors.primary,
                          ),
                        ),
                      ),
                    ],
                    if (isMe) ...[
                      const SizedBox(width: 4),
                      const Text('나',
                        style: TextStyle(fontSize: 11, color: AppColors.text3),
                      ),
                    ],
                    const SizedBox(width: 6),
                    TenantBadge(type: user.memberType),
                  ],
                ),
                const SizedBox(height: 1),
                Text(
                  user.tenantName ?? '',
                  style: const TextStyle(fontSize: 11, color: AppColors.text3),
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
          if (invited) ...[
            IconButton(
              icon: const Icon(Icons.refresh, size: 16, color: AppColors.text3),
              tooltip: '초대 다시 보내기',
              onPressed: () {},
            ),
            IconButton(
              icon: const Icon(Icons.close, size: 16, color: AppColors.danger),
              tooltip: '초대 취소',
              onPressed: () {},
            ),
          ],
        ],
      ),
    );
  }
}
