// 경로: lib/features/chat/chat_list_screen.dart
// 기능: 채팅 목록 + 카테고리 칩 + FAB(새 채팅) + 검색

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_slidable/flutter_slidable.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/chat_room.dart';
import '../../models/user.dart';
import '../../providers/chat_provider.dart';
import '../../widgets/avatar.dart';
import '../../widgets/group_avatar.dart';
import '../../widgets/tenant_badge.dart';
import '../../widgets/filter_chips.dart';
import '../../utils/date_format.dart';
import '../../utils/mock_data.dart';
import 'new_chat_sheet.dart';
import '../../providers/direct_requests_provider.dart';

class ChatListScreen extends ConsumerStatefulWidget {
  const ChatListScreen({super.key});

  @override
  ConsumerState<ChatListScreen> createState() => _ChatListScreenState();
}

class _ChatListScreenState extends ConsumerState<ChatListScreen> {
  String _filter = 'all';

  @override
  Widget build(BuildContext context) {
    final all = ref.watch(roomsProvider);

    final filtered = switch (_filter) {
      'unread'  => all.where((r) => r.unreadCount > 0).toList(),
      'tenant'  => all.where((r) => r.roomTag == MemberType.tenant).toList(),
      'erp'     => all.where((r) => r.roomTag == MemberType.erp).toList(),
      _         => all,
    };

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        title: const Text('채팅', style: AppText.headerTitle),
        actions: [
          IconButton(
            onPressed: () => context.push('/search/chats'),
            icon: const Icon(Icons.search, size: 22),
          ),
          IconButton(
            onPressed: () => _openNewChatSheet(context),
            icon: const Icon(Icons.edit_note, size: 22),
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: Column(
        children: [
          // ── 대화 요청 배너 (웹 Sidebar.jsx pendingDirectRequests 배너) ──
          const _PendingDirectRequestsBanner(),
          FilterChipsBar(
            items: [
              (key: 'all',     label: '전체', count: all.length),
              (key: 'unread',  label: '안읽음', count: null),
              (key: 'tenant',  label: '사내', count: null),
              (key: 'erp',     label: '협업', count: null),
            ],
            activeKey: _filter,
            onSelect: (k) => setState(() => _filter = k),
          ),
          Expanded(
            child: filtered.isEmpty
              ? _buildEmpty()
              : ListView.builder(
                  itemCount: filtered.length,
                  itemBuilder: (_, i) => _ChatRoomTile(room: filtered[i]),
                ),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton(
        // IndexedStack 내 다른 탭의 FAB 와 hero 태그 충돌 방지
        heroTag: 'fab-chat-list',
        onPressed: () => _openNewChatSheet(context),
        backgroundColor: AppColors.primary,
        elevation: 2,
        child: const Icon(Icons.edit, color: Colors.white),
      ),
    );
  }

  Widget _buildEmpty() => const Center(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(Icons.chat_bubble_outline, size: 48, color: AppColors.text3),
        SizedBox(height: 12),
        Text('채팅이 없습니다', style: TextStyle(color: AppColors.text3, fontSize: 13)),
      ],
    ),
  );

  void _openNewChatSheet(BuildContext context) {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => const NewChatSheet(),
    );
  }
}

class _ChatRoomTile extends ConsumerWidget {
  final ChatRoom room;
  const _ChatRoomTile({required this.room});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Slidable(
      key: ValueKey(room.id),
      endActionPane: ActionPane(
        motion: const BehindMotion(),
        children: [
          SlidableAction(
            onPressed: (_) => ref.read(roomsProvider.notifier).toggleMute(room.id),
            backgroundColor: AppColors.bgTertiary,
            foregroundColor: AppColors.text1,
            icon: room.muted ? Icons.notifications_active : Icons.notifications_off,
            label: room.muted ? '알림' : '음소거',
          ),
          SlidableAction(
            onPressed: (_) => _confirmLeave(context, ref),
            backgroundColor: AppColors.danger,
            foregroundColor: Colors.white,
            icon: Icons.logout,
            label: '나가기',
          ),
        ],
      ),
      startActionPane: ActionPane(
        motion: const BehindMotion(),
        children: [
          SlidableAction(
            onPressed: (_) => ref.read(roomsProvider.notifier).toggleFavorite(room.id),
            backgroundColor: AppColors.warningBg,
            foregroundColor: AppColors.warning,
            icon: room.favorite ? Icons.star : Icons.star_border,
            label: '즐겨찾기',
          ),
        ],
      ),
      child: InkWell(
        onTap: () {
          ref.read(roomsProvider.notifier).markRead(room.id);
          context.push('/chat/${room.id}');
        },
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          child: Row(
            children: [
              // 그룹: 분할 아바타 / 1:1: 단일 아바타 (프로필 이미지 동기화)
              room.type == RoomType.group
                ? GroupAvatar(
                    members: room.memberIds.map(MockData.userById).toList(),
                    size: 44,
                  )
                : Avatar(
                    userId: room.peer?.id ?? room.id,
                    name: room.peer?.username ?? room.name,
                    online: room.peer?.online ?? false,
                    avatarBase64: room.peer?.avatarBase64,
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
                          child: Text(room.name,
                            style: AppText.itemTitle,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        if (room.type == RoomType.group) ...[
                          const SizedBox(width: 6),
                          Text('${room.memberIds.length}',
                            style: const TextStyle(fontSize: 11, color: AppColors.text2),
                          ),
                        ],
                        if (room.roomTag != null && room.type == RoomType.direct) ...[
                          const SizedBox(width: 6),
                          TenantBadge(type: room.roomTag!),
                        ],
                        if (room.muted) ...[
                          const SizedBox(width: 4),
                          const Icon(
                            Icons.notifications_off,
                            size: 12,
                            color: AppColors.text3,
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      room.lastMessage ?? '대화를 시작하세요',
                      style: AppText.itemSub,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  if (room.lastMessageAt != null)
                    Text(AppDate.chatListTime(room.lastMessageAt!),
                      style: const TextStyle(fontSize: 10, color: AppColors.text3),
                    ),
                  if (room.unreadCount > 0) ...[
                    const SizedBox(height: 4),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                      decoration: BoxDecoration(
                        color: AppColors.danger,
                        borderRadius: BorderRadius.circular(9),
                      ),
                      constraints: const BoxConstraints(minWidth: 18),
                      alignment: Alignment.center,
                      child: Text(
                        room.unreadCount > 99 ? '99+' : '${room.unreadCount}',
                        style: const TextStyle(
                          color: Colors.white, fontSize: 10, fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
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
    if (ok == true) await ref.read(roomsProvider.notifier).leaveRoom(room.id);
  }
}

// ── 대화 요청 인라인 배너 ──────────────────────────────────────
// 웹: Sidebar.jsx 의 pendingDirectRequests 배너 (라인 730~800)
class _PendingDirectRequestsBanner extends ConsumerWidget {
  const _PendingDirectRequestsBanner();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final pending = ref.watch(pendingDirectRequestsProvider);
    if (pending.isEmpty) return const SizedBox.shrink();

    return Container(
      margin: const EdgeInsets.fromLTRB(8, 4, 8, 2),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFBEB),
        border: Border.all(color: const Color(0xFFFDE68A)),
        borderRadius: BorderRadius.circular(9),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // 헤더
          Row(
            children: [
              const Icon(Icons.info_outline, size: 11, color: Color(0xFFC2410C)),
              const SizedBox(width: 4),
              Text(
                '대화 요청 ${pending.length}건 대기 중',
                style: const TextStyle(
                  fontSize: 9.5,
                  fontWeight: FontWeight.w700,
                  color: Color(0xFF92400E),
                ),
              ),
            ],
          ),
          const SizedBox(height: 5),
          // 요청 목록 (최대 3개)
          ...pending.take(3).map(
            (req) => _RequestRow(
              req: req,
              onRespond: (action) async {
                try {
                  if (action == 'accept') {
                    await ref.read(pendingDirectRequestsProvider.notifier).accept(req.requesterId);
                  } else {
                    await ref.read(pendingDirectRequestsProvider.notifier).reject(req.requesterId);
                  }
                } catch (e) {
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(
                        content: Text('${action == 'accept' ? '수락' : '거절'} 실패: $e'),
                        behavior: SnackBarBehavior.floating,
                      ),
                    );
                  }
                }
              },
            ),
          ),
          // 3건 초과 안내
          if (pending.length > 3) ...[
            const SizedBox(height: 2),
            Text(
              '외 ${pending.length - 3}건 더 있음',
              style: const TextStyle(
                fontSize: 9.5,
                color: Color(0xFFB45309),
              ),
              textAlign: TextAlign.center,
            ),
          ],
        ],
      ),
    );
  }
}

class _RequestRow extends StatefulWidget {
  final dynamic req;
  final Future<void> Function(String action) onRespond;
  const _RequestRow({required this.req, required this.onRespond});
  @override
  State<_RequestRow> createState() => _RequestRowState();
}

class _RequestRowState extends State<_RequestRow> {
  bool _busy = false;

  Future<void> _tap(String action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await widget.onRespond(action);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final req = widget.req;
    final name = req.requesterName as String? ?? '알 수 없음';
    final company = req.requesterTenant as String? ?? '';
    final isOnetime = req.isOnetime as bool? ?? false;
    final isPartner = req.isPartner as bool? ?? false;

    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Row(
        children: [
          // 아바타
          Container(
            width: 26, height: 26,
            decoration: BoxDecoration(
              color: isOnetime
                  ? const Color(0xFFF59E0B)
                  : (isPartner ? const Color(0xFF10B981) : AppColors.primary),
              shape: BoxShape.circle,
            ),
            alignment: Alignment.center,
            child: Text(
              name.isNotEmpty ? name[0].toUpperCase() : '?',
              style: const TextStyle(
                fontSize: 10, fontWeight: FontWeight.w700, color: Colors.white,
              ),
            ),
          ),
          const SizedBox(width: 7),
          // 이름 + 회사
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        name,
                        style: const TextStyle(
                          fontSize: 10.5, fontWeight: FontWeight.w500,
                          color: AppColors.text1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        maxLines: 1,
                      ),
                    ),
                    if (isOnetime) ...[
                      const SizedBox(width: 4),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFEF3C7),
                          borderRadius: BorderRadius.circular(3),
                        ),
                        child: const Text(
                          '1회성',
                          style: TextStyle(fontSize: 8, color: Color(0xFF92400E)),
                        ),
                      ),
                    ] else if (isPartner) ...[
                      const SizedBox(width: 4),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF0FDF4),
                          borderRadius: BorderRadius.circular(3),
                        ),
                        child: const Text(
                          '파트너',
                          style: TextStyle(fontSize: 8, color: Color(0xFF166534)),
                        ),
                      ),
                    ],
                  ],
                ),
                if (company.isNotEmpty)
                  Text(
                    company,
                    style: const TextStyle(fontSize: 9, color: AppColors.text2),
                  ),
              ],
            ),
          ),
          // 수락/거절 버튼
          if (_busy)
            const SizedBox(
              width: 16, height: 16,
              child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.primary),
            )
          else
            Row(
              children: [
                _ActionBtn(
                  label: '수락', color: AppColors.primary,
                  onTap: () => _tap('accept'),
                ),
                const SizedBox(width: 3),
                _ActionBtn(
                  label: '거절', color: AppColors.text2,
                  backgroundColor: const Color(0xFFF1F5F9),
                  onTap: () => _tap('reject'),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class _ActionBtn extends StatelessWidget {
  final String label;
  final Color color;
  final Color? backgroundColor;
  final VoidCallback onTap;
  const _ActionBtn({
    required this.label, required this.color,
    this.backgroundColor, required this.onTap,
  });
  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: backgroundColor ?? color,
          borderRadius: BorderRadius.circular(5),
        ),
        child: Text(label,
          style: TextStyle(
            fontSize: 9, fontWeight: FontWeight.w600,
            color: backgroundColor != null ? color : Colors.white,
          ),
        ),
      ),
    );
  }
}
