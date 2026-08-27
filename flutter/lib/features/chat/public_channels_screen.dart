// 경로: lib/features/chat/public_channels_screen.dart
// 기능: 공개방 찾기 — 사내 공식 채널 / 동호회 입장
//   카테고리: 공식 / 부서 / 동호회 / 프로젝트

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/chat_room.dart';
import '../../models/user.dart';
import '../../providers/chat_provider.dart';

class PublicChannelsScreen extends ConsumerStatefulWidget {
  const PublicChannelsScreen({super.key});

  @override
  ConsumerState<PublicChannelsScreen> createState() => _PublicChannelsScreenState();
}

class _PublicChannelsScreenState extends ConsumerState<PublicChannelsScreen> {
  String _category = 'all';

  static const _channels = <_PublicChannel>[
    _PublicChannel('pc1', 'official', '📢 전사 공지방', '회사 공식 공지가 발송되는 채널', 248, true),
    _PublicChannel('pc2', 'official', '🏢 임원 회의실',  '경영진 공지 및 안건', 12, false),
    _PublicChannel('pc3', 'department', '💼 영업팀 공식방',  '영업팀 공식 채널', 24, true),
    _PublicChannel('pc4', 'department', '🛠️ 개발팀 공식방',  '개발팀 공식 채널', 31, false),
    _PublicChannel('pc5', 'department', '🧾 인사팀 공식방',  '복리후생·인사 안내', 18, false),
    _PublicChannel('pc6', 'club',       '📚 독서모임',       '월 1회 책 토론', 14, false),
    _PublicChannel('pc7', 'club',       '🏃 러닝크루',       '주말 한강 러닝', 9,  false),
    _PublicChannel('pc8', 'club',       '🎮 보드게임',       '금요일 보드게임 모임', 21, false),
    _PublicChannel('pc9', 'project',    '📊 Q2 매출 TF',     '분기 매출 분석 TF', 8, false),
    _PublicChannel('pc10','project',    '🚀 모바일앱 전환',  'Flutter 전환 프로젝트', 6, true),
  ];

  @override
  Widget build(BuildContext context) {
    final filtered = _category == 'all'
      ? _channels
      : _channels.where((c) => c.category == _category).toList();

    final byCategory = <String, List<_PublicChannel>>{};
    for (final c in filtered) {
      byCategory.putIfAbsent(c.category, () => []).add(c);
    }

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new, size: 20),
          onPressed: () => context.pop(),
        ),
        title: const Text('공개방 찾기', style: AppText.headerTitle),
        actions: [
          IconButton(onPressed: () {}, icon: const Icon(Icons.search, size: 22)),
          const SizedBox(width: 4),
        ],
      ),
      body: Column(
        children: [
          _buildFilters(),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.symmetric(vertical: 4),
              children: [
                for (final entry in byCategory.entries) ...[
                  Container(
                    color: AppColors.bgSecondary,
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 6),
                    child: Text(
                      _categoryLabel(entry.key),
                      style: const TextStyle(
                        fontSize: 11, fontWeight: FontWeight.w500,
                        color: AppColors.text2, letterSpacing: 0.3,
                      ),
                    ),
                  ),
                  for (final c in entry.value) _buildChannelTile(c),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFilters() {
    return Container(
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.border2, width: 0.5)),
      ),
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
      height: 40,
      child: ListView(
        scrollDirection: Axis.horizontal,
        children: [
          _filterChip('all', '전체'),
          _filterChip('official', '공식'),
          _filterChip('department', '부서'),
          _filterChip('club', '동호회'),
          _filterChip('project', '프로젝트'),
        ],
      ),
    );
  }

  Widget _filterChip(String key, String label) {
    final active = key == _category;
    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: GestureDetector(
        onTap: () => setState(() => _category = key),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
          decoration: BoxDecoration(
            color: active ? AppColors.primary : Colors.transparent,
            borderRadius: BorderRadius.circular(14),
            border: active ? null : Border.all(color: AppColors.border1),
          ),
          alignment: Alignment.center,
          child: Text(label,
            style: TextStyle(
              fontSize: 12,
              fontWeight: active ? FontWeight.w500 : FontWeight.normal,
              color: active ? Colors.white : AppColors.text2,
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildChannelTile(_PublicChannel c) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      child: Row(
        children: [
          Container(
            width: 44, height: 44,
            decoration: BoxDecoration(
              color: AppColors.bgTertiary,
              borderRadius: BorderRadius.circular(12),
            ),
            alignment: Alignment.center,
            child: Text(c.name.characters.first,
              style: const TextStyle(fontSize: 22),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(c.name.substring(c.name.indexOf(' ') + 1),
                        style: AppText.itemTitle,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    const SizedBox(width: 4),
                    Text('${c.memberCount}',
                      style: const TextStyle(fontSize: 11, color: AppColors.text2),
                    ),
                  ],
                ),
                const SizedBox(height: 2),
                Text(c.description,
                  style: AppText.itemSub,
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          c.joined
            ? OutlinedButton(
                onPressed: () => _enterChannel(c),
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppColors.text2,
                  side: const BorderSide(color: AppColors.border1),
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 0),
                  minimumSize: const Size(0, 28),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)),
                ),
                child: const Text('입장', style: TextStyle(fontSize: 11)),
              )
            : ElevatedButton(
                onPressed: () => _joinChannel(c),
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.primary,
                  foregroundColor: Colors.white,
                  elevation: 0,
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 0),
                  minimumSize: const Size(0, 28),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)),
                ),
                child: const Text('가입', style: TextStyle(fontSize: 11)),
              ),
        ],
      ),
    );
  }

  void _joinChannel(_PublicChannel c) {
    // 새 채팅방으로 추가 후 진입 (mock)
    final room = ChatRoom(
      id: 'pub-${c.id}',
      type: RoomType.group,
      name: c.name.substring(c.name.indexOf(' ') + 1),
      memberIds: ['me', 'u1', 'u2', 'u3'], // mock 참여자
      lastMessage: c.description,
      lastMessageAt: DateTime.now(),
      roomTag: MemberType.tenant,
    );
    ref.read(roomsProvider.notifier).addRoom(room);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('${c.name.substring(c.name.indexOf(' ') + 1)}에 가입했습니다',
          style: const TextStyle(fontSize: 13),
        ),
        behavior: SnackBarBehavior.floating,
        duration: const Duration(seconds: 2),
      ),
    );
    context.pushReplacement('/chat/${room.id}');
  }

  void _enterChannel(_PublicChannel c) {
    // 가입된 채널 — 기존 mock 채팅방 매핑 가정
    // 실제로는 channelId → roomId 매핑이 서버에서 와야 함
    context.pushReplacement('/chat/r1'); // mock으로 r1 사용
  }

  String _categoryLabel(String key) => switch (key) {
    'official'   => '공식 채널',
    'department' => '부서 채널',
    'club'       => '동호회',
    'project'    => '프로젝트',
    _            => '기타',
  };
}

class _PublicChannel {
  final String id;
  final String category;
  final String name;
  final String description;
  final int memberCount;
  final bool joined;
  const _PublicChannel(this.id, this.category, this.name, this.description, this.memberCount, this.joined);
}
