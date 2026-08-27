// 경로: lib/features/chat/widgets/chat_drawer.dart
// 기능: 채팅방 우측 슬라이드 드로어
//   멤버 초대 분기:
//     1:1 → /new-chat/users/group?from=<roomId>  (그룹방 만들기 다이얼로그)
//     그룹 → /new-chat/users/addMembers?roomId=<roomId>  (다이얼로그 스킵, 즉시 추가)

import 'package:flutter/material.dart';
import 'package:flutter/services.dart'; // Clipboard
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../theme/app_colors.dart';
import '../../../models/chat_room.dart';
import '../../../providers/chat_provider.dart';
import '../../../widgets/avatar.dart';
import '../../../widgets/group_avatar.dart';
import '../../../utils/mock_data.dart';

class ChatDrawer extends ConsumerWidget {
  final ChatRoom room;
  const ChatDrawer({super.key, required this.room});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isGroup = room.type == RoomType.group;

    return Drawer(
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(),
      width: MediaQuery.of(context).size.width * 0.8,
      child: SafeArea(
        child: Column(
          children: [
            _buildHeader(),
            Expanded(
              child: ListView(
                padding: EdgeInsets.zero,
                children: [
                  _section([
                    _row(
                      icon: Icons.phone_outlined, label: '음성통화',
                      onTap: () {
                        Navigator.pop(context);
                        context.push('/call/voice/${room.id}');
                      },
                    ),
                    _row(
                      icon: Icons.school_outlined,
                      label: isGroup ? '영상강의' : '영상통화',
                      onTap: () {
                        Navigator.pop(context);
                        context.push('/call/video/${room.id}');
                      },
                    ),
                    _row(
                      icon: Icons.person_add_outlined,
                      label: isGroup ? '멤버 추가' : '멤버 초대 (그룹 전환)',
                      onTap: () {
                        Navigator.pop(context);
                        if (isGroup) {
                          context.push('/new-chat/users/addMembers?roomId=${room.id}');
                        } else {
                          context.push('/new-chat/users/group?from=${room.id}');
                        }
                      },
                    ),
                    _row(
                      icon: Icons.link, label: '1회용 링크 생성',
                      onTap: () {
                        Navigator.pop(context);
                        _showInviteLink(context);
                      },
                    ),
                  ]),
                  _section([
                    _toggleRow(
                      icon: Icons.star_border, label: '즐겨찾기',
                      value: room.favorite,
                      onChanged: (_) => ref.read(roomsProvider.notifier).toggleFavorite(room.id),
                    ),
                    _toggleRow(
                      icon: Icons.notifications_off_outlined, label: '알림 끄기',
                      value: room.muted,
                      onChanged: (_) => ref.read(roomsProvider.notifier).toggleMute(room.id),
                    ),
                  ]),
                  _section([
                    _row(
                      icon: Icons.tune, label: '방 설정',
                      onTap: () => _showRoomSettings(context, ref),
                    ),
                  ]),
                  _section([
                    _row(
                      icon: Icons.shield_outlined, label: '차단하기',
                      danger: true, onTap: () {},
                    ),
                    _row(
                      icon: Icons.logout, label: '채팅방 나가기',
                      danger: true,
                      onTap: () => _confirmLeave(context, ref),
                    ),
                  ]),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildHeader() => Container(
    decoration: const BoxDecoration(
      color: AppColors.bgTertiary,
      border: Border(bottom: BorderSide(color: AppColors.border1, width: 0.5)),
    ),
    padding: const EdgeInsets.all(16),
    child: Row(
      children: [
        room.type == RoomType.group
          ? GroupAvatar(
              members: room.memberIds.map(MockData.userById).toList(),
              size: 42,
            )
          : Avatar(
              userId: room.peer?.id ?? room.id,
              name: room.peer?.username ?? room.name,
              avatarBase64: room.peer?.avatarBase64,
              size: 42,
            ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(room.name,
                style: const TextStyle(
                  fontSize: 14, fontWeight: FontWeight.w500, color: AppColors.text1,
                ),
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: 2),
              Text(
                room.type == RoomType.group
                  ? '참여 ${room.memberIds.length}명'
                  : (room.peer?.tenantName ?? ''),
                style: const TextStyle(fontSize: 11, color: AppColors.text2),
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
        ),
      ],
    ),
  );

  Widget _section(List<Widget> children) => Container(
    decoration: const BoxDecoration(
      color: Colors.white,
      border: Border(bottom: BorderSide(color: AppColors.divider, width: 0.5)),
    ),
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: Column(children: children),
  );

  Widget _row({
    required IconData icon,
    required String label,
    VoidCallback? onTap,
    bool danger = false,
  }) {
    final color = danger ? AppColors.danger : AppColors.text1;
    return ListTile(
      onTap: onTap,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16),
      dense: true,
      visualDensity: const VisualDensity(vertical: -2),
      leading: Icon(icon, size: 20, color: danger ? AppColors.danger : AppColors.text2),
      title: Text(label, style: TextStyle(fontSize: 13, color: color)),
    );
  }

  Widget _toggleRow({
    required IconData icon,
    required String label,
    required bool value,
    required ValueChanged<bool> onChanged,
  }) => ListTile(
    onTap: () => onChanged(!value),
    contentPadding: const EdgeInsets.symmetric(horizontal: 16),
    dense: true,
    visualDensity: const VisualDensity(vertical: -2),
    leading: Icon(icon, size: 20, color: AppColors.text2),
    title: Text(label, style: const TextStyle(fontSize: 13, color: AppColors.text1)),
    trailing: Switch.adaptive(
      value: value,
      onChanged: onChanged,
      activeColor: AppColors.primary,
    ),
  );

  Future<void> _showRoomSettings(BuildContext context, WidgetRef ref) async {
    final ctrl = TextEditingController(text: room.name);
    final newName = await showDialog<String>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('방 설정', style: TextStyle(fontSize: 15)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('방 이름',
              style: TextStyle(fontSize: 11, color: AppColors.text2),
            ),
            const SizedBox(height: 4),
            TextField(
              controller: ctrl,
              autofocus: true,
              decoration: const InputDecoration(isDense: true),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('취소')),
          TextButton(
            onPressed: () => Navigator.pop(context, ctrl.text.trim()),
            child: const Text('저장'),
          ),
        ],
      ),
    );
    if (newName == null || newName.isEmpty || newName == room.name) return;
    await ref.read(roomsProvider.notifier).renameRoom(room.id, newName);
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            '방 이름이 "$newName" 으로 변경되었습니다',
            style: const TextStyle(fontSize: 13),
          ),
          behavior: SnackBarBehavior.floating,
          duration: const Duration(seconds: 2),
        ),
      );
    }
  }

  // ── 1회용 초대 링크 ──
  // 실제 클립보드 복사 동작 (Clipboard.setData)
  void _showInviteLink(BuildContext context) {
    final link = 'https://assettalk.app/invite/${DateTime.now().millisecondsSinceEpoch}';
    showDialog<void>(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        title: const Text('1회용 초대 링크', style: TextStyle(fontSize: 15)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              '아래 링크를 외부 파트너에게 공유하면\n방에 1회 참여할 수 있습니다.',
              style: TextStyle(fontSize: 12, color: AppColors.text2, height: 1.4),
            ),
            const SizedBox(height: 12),
            // 링크 표시 (탭하면 전체 텍스트 선택 가능)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: AppColors.bgTertiary,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: AppColors.border1),
              ),
              child: SelectableText(
                link,
                style: const TextStyle(fontSize: 11, color: AppColors.primary),
              ),
            ),
            const SizedBox(height: 6),
            const Row(
              children: [
                Icon(Icons.info_outline, size: 11, color: AppColors.text3),
                SizedBox(width: 4),
                Text('링크는 1회만 사용 가능하며 24시간 후 만료됩니다',
                  style: TextStyle(fontSize: 10, color: AppColors.text3),
                ),
              ],
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogCtx),
            child: const Text('닫기', style: TextStyle(color: AppColors.text2)),
          ),
          // 실제 클립보드 복사 동작
          ElevatedButton.icon(
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.primary,
              foregroundColor: Colors.white,
              elevation: 0,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
            icon: const Icon(Icons.content_copy, size: 14),
            label: const Text('복사', style: TextStyle(fontSize: 13)),
            onPressed: () async {
              // ✅ 실제 시스템 클립보드에 복사
              await Clipboard.setData(ClipboardData(text: link));
              if (!dialogCtx.mounted) return;
              Navigator.pop(dialogCtx);
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(
                  content: Row(
                    children: [
                      Icon(Icons.check_circle, color: Colors.white, size: 16),
                      SizedBox(width: 6),
                      Text(
                        '링크가 클립보드에 복사되었습니다',
                        style: TextStyle(fontSize: 13),
                      ),
                    ],
                  ),
                  behavior: SnackBarBehavior.floating,
                  duration: Duration(seconds: 2),
                  backgroundColor: AppColors.primary,
                ),
              );
            },
          ),
        ],
      ),
    );
  }

  Future<void> _confirmLeave(BuildContext context, WidgetRef ref) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('채팅방 나가기'),
        content: Text('${room.name}에서 나가시겠습니까?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('취소')),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            style: TextButton.styleFrom(foregroundColor: AppColors.danger),
            child: const Text('나가기'),
          ),
        ],
      ),
    );
    if (ok == true && context.mounted) {
      await ref.read(roomsProvider.notifier).leaveRoom(room.id);
      if (!context.mounted) return;
      Navigator.pop(context);
      context.pop();
    }
  }
}
