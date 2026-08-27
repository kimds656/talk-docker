// 경로: lib/features/chat/forward_screen.dart
// 기능: 메시지 전달 대상 선택
//   - 채팅방 다중 선택 (체크박스)
//   - 친구 다중 선택 → 1:1 방 자동 생성/검색
//   - 검색창으로 빠른 필터링
//   - 하단 "전달 (n)" 버튼으로 일괄 전달

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/chat_room.dart';
import '../../models/message.dart';
import '../../models/user.dart';
import '../../providers/chat_provider.dart';
import '../../widgets/avatar.dart';
import '../../widgets/tenant_badge.dart';
import '../../utils/date_format.dart';

class ForwardScreen extends ConsumerStatefulWidget {
  final Message message;
  const ForwardScreen({super.key, required this.message});

  @override
  ConsumerState<ForwardScreen> createState() => _ForwardScreenState();
}

class _ForwardScreenState extends ConsumerState<ForwardScreen> {
  final Set<String> _selectedRoomIds = {};
  final Set<String> _selectedUserIds = {};
  final _searchCtrl = TextEditingController();
  String _query = '';

  int get _totalSelected => _selectedRoomIds.length + _selectedUserIds.length;

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  // 미리보기 텍스트 구성
  String get _previewText {
    final m = widget.message;
    return switch (m.type) {
      MessageType.text       => m.text ?? '',
      MessageType.image      => '🖼️ 사진',
      MessageType.file       => '📎 ${m.file?.name ?? '파일'}',
      MessageType.callRecord => '📞 통화 기록',
      MessageType.system     => m.text ?? '시스템 메시지',
    };
  }

  Future<void> _doForward() async {
    if (_totalSelected == 0) return;

    final roomsNotifier = ref.read(roomsProvider.notifier);
    final targetRoomIds = <String>{..._selectedRoomIds};

    // 친구 선택 → 1:1 방 찾거나 생성
    for (final uid in _selectedUserIds) {
      final user = ref.read(usersProvider).firstWhere((u) => u.id == uid);
      final room = roomsNotifier.getOrCreateDirect(user);
      targetRoomIds.add(room.id);
    }

    // 각 방에 메시지 전달
    int succeeded = 0;
    for (final rid in targetRoomIds) {
      final ok = ref.read(messagesProvider(rid).notifier).forward(widget.message);
      if (ok) succeeded++;
    }

    if (!mounted) return;

    if (succeeded == 0) {
      _toast('이 메시지는 전달할 수 없습니다');
      return;
    }
    _toast('$succeeded건 전달 완료');
    context.pop();
  }

  void _toast(String msg) => ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      content: Text(msg, style: const TextStyle(fontSize: 13)),
      behavior: SnackBarBehavior.floating,
      duration: const Duration(seconds: 2),
    ),
  );

  bool _matchesQuery(String text) {
    if (_query.isEmpty) return true;
    return text.toLowerCase().contains(_query.toLowerCase());
  }

  @override
  Widget build(BuildContext context) {
    final rooms = ref.watch(roomsProvider).where(
      (r) => _matchesQuery(r.name) || _matchesQuery(r.peer?.username ?? ''),
    ).toList();
    final users = ref.watch(usersProvider).where(
      (u) => _matchesQuery(u.username) || _matchesQuery(u.tenantName ?? ''),
    ).toList();

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.close, size: 22),
          onPressed: () => context.pop(),
        ),
        title: Row(
          children: [
            const Text('전달', style: AppText.headerTitle),
            if (_totalSelected > 0) ...[
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                decoration: BoxDecoration(
                  color: AppColors.primary,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text('$_totalSelected',
                  style: const TextStyle(
                    color: Colors.white, fontSize: 11, fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
      body: Column(
        children: [
          _buildPreview(),
          _buildSearch(),
          Expanded(
            child: _buildList(rooms, users),
          ),
          _buildFooter(),
        ],
      ),
    );
  }

  // ── 전달할 메시지 미리보기 ──
  Widget _buildPreview() {
    return Container(
      width: double.infinity,
      decoration: const BoxDecoration(
        color: AppColors.bgTertiary,
        border: Border(bottom: BorderSide(color: AppColors.border2, width: 0.5)),
      ),
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
      child: Row(
        children: [
          Container(width: 3, height: 28, color: AppColors.primary),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(widget.message.senderName ?? '메시지 전달',
                  style: const TextStyle(
                    fontSize: 11, fontWeight: FontWeight.w500, color: AppColors.primary,
                  ),
                ),
                const SizedBox(height: 1),
                Text(_previewText,
                  style: const TextStyle(fontSize: 12, color: AppColors.text2),
                  maxLines: 2, overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // ── 검색창 ──
  Widget _buildSearch() {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.border2, width: 0.5)),
      ),
      child: Container(
        height: 36,
        decoration: BoxDecoration(
          color: AppColors.bgSecondary,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppColors.border1),
        ),
        child: Row(
          children: [
            const Padding(
              padding: EdgeInsets.only(left: 10, right: 6),
              child: Icon(Icons.search, size: 16, color: AppColors.text3),
            ),
            Expanded(
              child: TextField(
                controller: _searchCtrl,
                style: const TextStyle(fontSize: 13, color: AppColors.text1),
                decoration: const InputDecoration(
                  hintText: '이름·회사 검색',
                  hintStyle: TextStyle(color: AppColors.text3, fontSize: 13),
                  isDense: true,
                  contentPadding: EdgeInsets.symmetric(vertical: 8),
                  border: InputBorder.none,
                  enabledBorder: InputBorder.none,
                  focusedBorder: InputBorder.none,
                ),
                onChanged: (v) => setState(() => _query = v.trim()),
              ),
            ),
            if (_query.isNotEmpty)
              IconButton(
                constraints: const BoxConstraints(),
                padding: const EdgeInsets.all(6),
                icon: const Icon(Icons.cancel, size: 16, color: AppColors.text3),
                onPressed: () {
                  _searchCtrl.clear();
                  setState(() => _query = '');
                },
              )
            else
              const SizedBox(width: 8),
          ],
        ),
      ),
    );
  }

  // ── 채팅방 + 친구 리스트 ──
  Widget _buildList(List<ChatRoom> rooms, List<User> users) {
    if (rooms.isEmpty && users.isEmpty) {
      return const Center(
        child: Text('검색 결과가 없습니다',
          style: TextStyle(color: AppColors.text3, fontSize: 13),
        ),
      );
    }
    return ListView(
      padding: const EdgeInsets.only(bottom: 12),
      children: [
        if (rooms.isNotEmpty) ...[
          _sectionHeader('채팅방  ${rooms.length}'),
          for (final r in rooms) _buildRoomTile(r),
        ],
        if (users.isNotEmpty) ...[
          _sectionHeader('친구  ${users.length}'),
          for (final u in users) _buildUserTile(u),
        ],
      ],
    );
  }

  Widget _sectionHeader(String label) => Container(
    color: AppColors.bgSecondary,
    padding: const EdgeInsets.fromLTRB(16, 8, 16, 6),
    child: Text(label,
      style: const TextStyle(
        fontSize: 11, fontWeight: FontWeight.w500,
        color: AppColors.text2, letterSpacing: 0.3,
      ),
    ),
  );

  // ── 채팅방 행 ──
  Widget _buildRoomTile(ChatRoom room) {
    final selected = _selectedRoomIds.contains(room.id);
    return InkWell(
      onTap: () => setState(() {
        if (selected) {
          _selectedRoomIds.remove(room.id);
        } else {
          _selectedRoomIds.add(room.id);
        }
      }),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Row(
          children: [
            _Checkbox(checked: selected),
            const SizedBox(width: 8),
            Avatar(
              userId: room.peer?.id ?? room.id,
              name: room.peer?.username ?? room.name,
              isGroup: room.type == RoomType.group,
              size: 40,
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
                        const SizedBox(width: 4),
                        Text('${room.memberIds.length}',
                          style: const TextStyle(fontSize: 11, color: AppColors.text2),
                        ),
                      ],
                      if (room.roomTag != null && room.type == RoomType.direct) ...[
                        const SizedBox(width: 6),
                        TenantBadge(type: room.roomTag!),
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
            if (room.lastMessageAt != null)
              Text(AppDate.chatListTime(room.lastMessageAt!),
                style: const TextStyle(fontSize: 10, color: AppColors.text3),
              ),
          ],
        ),
      ),
    );
  }

  // ── 친구 행 ──
  Widget _buildUserTile(User user) {
    final selected = _selectedUserIds.contains(user.id);
    return InkWell(
      onTap: () => setState(() {
        if (selected) {
          _selectedUserIds.remove(user.id);
        } else {
          _selectedUserIds.add(user.id);
        }
      }),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Row(
          children: [
            _Checkbox(checked: selected),
            const SizedBox(width: 8),
            Avatar(
              userId: user.id,
              name: user.username,
              online: user.online,
              size: 40,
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

  // ── 하단 전달 버튼 ──
  Widget _buildFooter() {
    final disabled = _totalSelected == 0;
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: AppColors.divider, width: 0.5)),
      ),
      padding: EdgeInsets.fromLTRB(16, 8, 16, MediaQuery.of(context).padding.bottom + 8),
      child: SizedBox(
        width: double.infinity,
        height: 48,
        child: ElevatedButton(
          onPressed: disabled ? null : _doForward,
          style: ElevatedButton.styleFrom(
            backgroundColor: AppColors.primary,
            foregroundColor: Colors.white,
            disabledBackgroundColor: AppColors.border1,
            disabledForegroundColor: AppColors.text3,
            elevation: 0,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              const Icon(Icons.send, size: 16),
              const SizedBox(width: 6),
              Text(
                disabled ? '전달 대상을 선택하세요' : '$_totalSelected건 전달',
                style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// ── 카톡 스타일 둥근 체크박스 ──
class _Checkbox extends StatelessWidget {
  final bool checked;
  const _Checkbox({required this.checked});

  @override
  Widget build(BuildContext context) {
    return AnimatedContainer(
      duration: const Duration(milliseconds: 120),
      width: 20, height: 20,
      decoration: BoxDecoration(
        color: checked ? AppColors.primary : Colors.transparent,
        border: Border.all(
          color: checked ? AppColors.primary : AppColors.border1,
          width: 1.5,
        ),
        shape: BoxShape.circle,
      ),
      child: checked
        ? const Icon(Icons.check, color: Colors.white, size: 14)
        : null,
    );
  }
}
