// 경로: lib/features/chat/user_picker_screen.dart
// 기능: 친구 선택 화면 — 1:1 / 그룹 만들기 / 기존 그룹에 멤버 추가
//   single:     한 명 선택 → 1:1 채팅방 진입
//   group:      여러 명 → 그룹명 입력 다이얼로그 → 새 그룹방 생성
//                ↳ fromRoomId 가 있으면 1:1 → 그룹 전환 (상대방 자동 선택)
//   addMembers: 기존 그룹방에 멤버 추가 (다이얼로그 스킵, 기존 멤버는 disabled)
//                ↳ targetRoomId 필수

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/chat_room.dart';
import '../../models/user.dart';
import '../../providers/chat_provider.dart';
import '../../widgets/avatar.dart';
import '../../widgets/tenant_badge.dart';

enum UserPickerMode { single, group, addMembers }

class UserPickerScreen extends ConsumerStatefulWidget {
  final UserPickerMode mode;
  final String? fromRoomId;    // group: 1:1 → 그룹 전환의 원본 1:1 방
  final String? targetRoomId;  // addMembers: 추가할 대상 그룹방

  const UserPickerScreen({
    super.key,
    required this.mode,
    this.fromRoomId,
    this.targetRoomId,
  });

  @override
  ConsumerState<UserPickerScreen> createState() => _UserPickerScreenState();
}

class _UserPickerScreenState extends ConsumerState<UserPickerScreen> {
  final Set<String> _selected = {};
  final _searchCtrl = TextEditingController();
  String _query = '';

  // 1:1 → 그룹 전환의 원래 상대방 ID (자동 선택, 해제 불가)
  String? _lockedPeerId;

  // addMembers 모드에서 이미 가입된 멤버 (선택 disabled)
  Set<String> _existingMemberIds = const {};

  bool get _isGroup => widget.mode == UserPickerMode.group;
  bool get _isAddMembers => widget.mode == UserPickerMode.addMembers;
  bool get _allowMulti => _isGroup || _isAddMembers;

  bool get _canProceed => _isAddMembers
    ? _newSelectionCount >= 1
    : (_isGroup ? _selected.length >= 2 : _selected.length == 1);

  /// addMembers 모드 — 새로 추가될 멤버 수 (기존 멤버 제외)
  int get _newSelectionCount =>
    _selected.where((id) => !_existingMemberIds.contains(id)).length;

  String get _title => switch (widget.mode) {
    UserPickerMode.single     => '1:1 대화 상대',
    UserPickerMode.group      => widget.fromRoomId != null ? '그룹방 전환' : '그룹 멤버 초대',
    UserPickerMode.addMembers => '멤버 추가',
  };

  String get _proceedLabel => switch (widget.mode) {
    UserPickerMode.single     => '대화',
    UserPickerMode.group      => '다음',
    UserPickerMode.addMembers => '추가',
  };

  @override
  void initState() {
    super.initState();
    // 1:1 → 그룹 전환: 상대방 자동 선택 + 해제 잠금
    if (widget.mode == UserPickerMode.group && widget.fromRoomId != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final room = ref.read(roomsProvider.notifier).byId(widget.fromRoomId!);
        if (room?.peer != null) {
          setState(() {
            _lockedPeerId = room!.peer!.id;
            _selected.add(_lockedPeerId!);
          });
        }
      });
    }
    // addMembers: 기존 멤버 set 미리 계산
    if (widget.mode == UserPickerMode.addMembers && widget.targetRoomId != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final room = ref.read(roomsProvider.notifier).byId(widget.targetRoomId!);
        if (room != null) {
          setState(() {
            _existingMemberIds = room.memberIds.toSet();
          });
        }
      });
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  void _toggle(String userId) {
    // 잠긴 1:1 상대는 해제 불가
    if (userId == _lockedPeerId) return;
    // addMembers 모드 — 기존 멤버는 토글 불가
    if (_isAddMembers && _existingMemberIds.contains(userId)) return;

    setState(() {
      if (_allowMulti) {
        if (_selected.contains(userId)) {
          _selected.remove(userId);
        } else {
          _selected.add(userId);
        }
      } else {
        _selected
          ..clear()
          ..add(userId);
      }
    });
  }

  Future<void> _proceed() async {
    if (!_canProceed) return;
    final users = ref.read(usersProvider);
    final selectedUsers = _selected
      .map(
        (id) => users.firstWhere(
          (u) => u.id == id,
          orElse: () => User(id: id, username: '?', email: ''),
        ),
      )
      .toList();

    switch (widget.mode) {
      case UserPickerMode.single:
        _enterDirectRoom(selectedUsers.first);
        break;
      case UserPickerMode.group:
        await _createGroupAndEnter(selectedUsers);
        break;
      case UserPickerMode.addMembers:
        _addToExistingRoom(selectedUsers);
        break;
    }
  }

  void _enterDirectRoom(User user) {
    final room = ref.read(roomsProvider.notifier).getOrCreateDirect(user);
    context.pushReplacement('/chat/${room.id}');
  }

  // ── 새 그룹방 생성 (1:1→그룹 전환 또는 신규) ──
  Future<void> _createGroupAndEnter(List<User> members) async {
    final defaultName = members.map((u) => u.username).take(3).join(', ')
      + (members.length > 3 ? ' 외 ${members.length - 3}명' : '');
    final ctrl = TextEditingController(text: defaultName);

    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('그룹방 만들기', style: TextStyle(fontSize: 15)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('${members.length}명을 초대합니다',
              style: const TextStyle(fontSize: 12, color: AppColors.text2),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: ctrl,
              autofocus: true,
              decoration: const InputDecoration(
                labelText: '그룹방 이름', isDense: true,
              ),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('취소')),
          TextButton(onPressed: () => Navigator.pop(context, true),  child: const Text('만들기')),
        ],
      ),
    );
    if (ok != true) return;
    final name = ctrl.text.trim().isEmpty ? defaultName : ctrl.text.trim();

    final memberIds = ['me', ...members.map((u) => u.id)];
    final newRoom = ChatRoom(
      id: 'r-${DateTime.now().microsecondsSinceEpoch}',
      type: RoomType.group,
      name: name,
      memberIds: memberIds,
      roomTag: _dominantType(members),
    );
    ref.read(roomsProvider.notifier).addRoom(newRoom);

    if (mounted) context.pushReplacement('/chat/${newRoom.id}');
  }

  // ── 기존 그룹방에 멤버 추가 (다이얼로그 스킵) ──
  void _addToExistingRoom(List<User> selectedUsers) {
    final newOnes = selectedUsers
      .where((u) => !_existingMemberIds.contains(u.id))
      .toList();
    if (newOnes.isEmpty) return;

    ref.read(roomsProvider.notifier).addMembers(
      widget.targetRoomId!,
      newOnes.map((u) => u.id).toList(),
    );

    // 시스템 메시지로 누가 초대됐는지 기록
    final names = newOnes.map((u) => u.username).join(', ');
    ref.read(messagesProvider(widget.targetRoomId!).notifier)
      .sendSystem('$names 님이 초대되었습니다');

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          '${newOnes.length}명을 추가했습니다',
          style: const TextStyle(fontSize: 13),
        ),
        behavior: SnackBarBehavior.floating,
        duration: const Duration(seconds: 2),
      ),
    );
    context.pop();
  }

  MemberType _dominantType(List<User> users) {
    final counts = <MemberType, int>{};
    for (final u in users) {
      counts[u.memberType] = (counts[u.memberType] ?? 0) + 1;
    }
    if (counts.isEmpty) return MemberType.tenant;
    return counts.entries.reduce((a, b) => a.value >= b.value ? a : b).key;
  }

  @override
  Widget build(BuildContext context) {
    final all = ref.watch(usersProvider);

    final visible = _isAddMembers
      // addMembers 모드는 이미 가입된 사용자도 표시 (disabled)
      ? all
      : all;

    final list = _query.isEmpty
      ? visible
      : visible.where(
          (u) =>
            u.username.toLowerCase().contains(_query.toLowerCase()) ||
            (u.tenantName ?? '').toLowerCase().contains(_query.toLowerCase()) ||
            (u.department ?? '').toLowerCase().contains(_query.toLowerCase()),
        ).toList();

    final groups = <String, List<User>>{};
    for (final u in list) {
      groups.putIfAbsent(u.tenantName ?? '기타', () => []).add(u);
    }

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.close, size: 22),
          onPressed: () => context.pop(),
        ),
        title: Row(
          children: [
            Text(_title, style: AppText.headerTitle),
            if (_allowMulti && _selected.isNotEmpty) ...[
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                decoration: BoxDecoration(
                  color: AppColors.primary,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(
                  _isAddMembers ? '$_newSelectionCount' : '${_selected.length}',
                  style: const TextStyle(
                    color: Colors.white, fontSize: 11, fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ],
        ),
        actions: [
          TextButton(
            onPressed: _canProceed ? _proceed : null,
            child: Text(
              _proceedLabel,
              style: TextStyle(
                color: _canProceed ? AppColors.primary : AppColors.text3,
                fontSize: 14,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          _buildSearch(),
          if (_allowMulti && _selected.isNotEmpty) _buildSelectedChips(all),
          Expanded(
            child: list.isEmpty
              ? const Center(child: Text('검색 결과가 없습니다', style: TextStyle(color: AppColors.text3)))
              : ListView(
                  children: [
                    for (final entry in groups.entries) ...[
                      Container(
                        color: AppColors.bgSecondary,
                        padding: const EdgeInsets.fromLTRB(16, 8, 16, 6),
                        child: Text(
                          '${entry.key}  ${entry.value.length}',
                          style: const TextStyle(
                            fontSize: 11, fontWeight: FontWeight.w500,
                            color: AppColors.text2, letterSpacing: 0.3,
                          ),
                        ),
                      ),
                      for (final u in entry.value) _buildUserTile(u),
                    ],
                  ],
                ),
          ),
        ],
      ),
    );
  }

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
                  hintText: '이름·회사·부서 검색',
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

  // ── 선택된 사용자 칩 (overflow 수정: 88px + 컴팩트 레이아웃) ──
  Widget _buildSelectedChips(List<User> all) {
    final selected = _selected
      .map(
        (id) => all.firstWhere(
          (u) => u.id == id,
          orElse: () => User(id: id, username: '?', email: ''),
        ),
      )
      .toList();
    return Container(
      height: 88, // 80 → 88: avatar(40) + gap(4) + text(14) + paddings 충분
      padding: const EdgeInsets.symmetric(vertical: 8),
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(bottom: BorderSide(color: AppColors.border2, width: 0.5)),
      ),
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        itemCount: selected.length,
        separatorBuilder: (_, __) => const SizedBox(width: 10),
        itemBuilder: (_, i) {
          final u = selected[i];
          final isLocked = u.id == _lockedPeerId;
          return SizedBox(
            width: 56,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    Avatar(
                      userId: u.id, name: u.username,
                      avatarBase64: u.avatarBase64, size: 40,
                    ),
                    if (!isLocked)
                      Positioned(
                        right: -2, top: -2,
                        child: GestureDetector(
                          onTap: () => _toggle(u.id),
                          child: Container(
                            width: 18, height: 18,
                            decoration: BoxDecoration(
                              color: AppColors.danger,
                              shape: BoxShape.circle,
                              border: Border.all(color: Colors.white, width: 1.5),
                            ),
                            alignment: Alignment.center,
                            child: const Icon(Icons.close, color: Colors.white, size: 10),
                          ),
                        ),
                      ),
                    if (isLocked)
                      Positioned(
                        right: -2, top: -2,
                        child: Container(
                          width: 18, height: 18,
                          decoration: BoxDecoration(
                            color: AppColors.text3,
                            shape: BoxShape.circle,
                            border: Border.all(color: Colors.white, width: 1.5),
                          ),
                          child: const Icon(Icons.lock, color: Colors.white, size: 9),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(u.username,
                  style: const TextStyle(fontSize: 11, color: AppColors.text2),
                  textAlign: TextAlign.center,
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _buildUserTile(User user) {
    final selected = _selected.contains(user.id);
    final isExistingMember = _isAddMembers && _existingMemberIds.contains(user.id);
    final isLocked = user.id == _lockedPeerId;

    return InkWell(
      onTap: () => _toggle(user.id),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Opacity(
          opacity: isExistingMember ? 0.45 : 1.0,
          child: Row(
            children: [
              _allowMulti
                ? _Checkbox(
                    checked: selected || isExistingMember,
                    locked: isLocked || isExistingMember,
                  )
                : _Radio(checked: selected),
              const SizedBox(width: 8),
              Avatar(
                userId: user.id, name: user.username,
                online: user.online, avatarBase64: user.avatarBase64, size: 40,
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
                        if (isExistingMember) ...[
                          const SizedBox(width: 4),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                            decoration: BoxDecoration(
                              color: AppColors.bgTertiary,
                              borderRadius: BorderRadius.circular(3),
                            ),
                            child: const Text('이미 참여',
                              style: TextStyle(fontSize: 9, color: AppColors.text3),
                            ),
                          ),
                        ],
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
      ),
    );
  }
}

class _Checkbox extends StatelessWidget {
  final bool checked;
  final bool locked;
  const _Checkbox({required this.checked, this.locked = false});

  @override
  Widget build(BuildContext context) {
    final color = locked ? AppColors.text3 : AppColors.primary;
    return AnimatedContainer(
      duration: const Duration(milliseconds: 120),
      width: 20, height: 20,
      decoration: BoxDecoration(
        color: checked ? color : Colors.transparent,
        border: Border.all(
          color: checked ? color : AppColors.border1, width: 1.5,
        ),
        shape: BoxShape.circle,
      ),
      child: checked
        ? Icon(locked ? Icons.lock : Icons.check, color: Colors.white, size: 12)
        : null,
    );
  }
}

class _Radio extends StatelessWidget {
  final bool checked;
  const _Radio({required this.checked});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 18, height: 18,
      decoration: BoxDecoration(
        border: Border.all(
          color: checked ? AppColors.primary : AppColors.border1, width: 1.5,
        ),
        shape: BoxShape.circle,
      ),
      alignment: Alignment.center,
      child: checked
        ? Container(
            width: 10, height: 10,
            decoration: const BoxDecoration(
              color: AppColors.primary, shape: BoxShape.circle,
            ),
          )
        : null,
    );
  }
}
