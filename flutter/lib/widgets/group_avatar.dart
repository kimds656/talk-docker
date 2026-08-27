// 경로: lib/widgets/group_avatar.dart
// 기능: 그룹 채팅방 분할 프로필 아바타 — 본인(나) 포함 전체 멤버 표시
//
//   정렬 순서 (4분할 시 좌상→우상→좌하→우하 순서):
//     1. 방장 (memberIds.first) — 가장 먼저
//     2. 본인 (나) — 방장이 본인이 아니라면 두 번째
//     3. 온라인 멤버
//     4. 오프라인 멤버
//
//   레이아웃:
//     1명: 단일 아바타
//     2명: 좌우 분할
//     3명: 좌측 1명(전체높이) + 우측 상하 분할
//     4명: 2x2 그리드
//     5명+: 좌상/우상/좌하 + 우하에 +N (3+1 패턴)

import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/user.dart';
import '../providers/auth_provider.dart';
import '../utils/avatar_gradient.dart';
import '../theme/app_colors.dart';
import 'avatar.dart';

class GroupAvatar extends ConsumerWidget {
  final List<User> members;
  final double size;

  const GroupAvatar({super.key, required this.members, this.size = 44});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(authProvider).user;

    // 'me' ID 또는 me.id 인 멤버를 currentUser 객체로 교체
    // (프로필 이미지 동기화 — 본인이 환경설정에서 변경한 이미지 즉시 반영)
    final mapped = members.map((u) {
      if (me != null && (u.id == 'me' || u.id == me.id)) return me;
      return u;
    }).toList();

    // 중복 제거
    final seen = <String>{};
    final uniq = mapped.where((u) => seen.add(u.id)).toList();

    // 정렬: 방장 → 나 → ONLINE → OFFLINE
    final sorted = _sortMembers(uniq, me);

    if (sorted.isEmpty) {
      return Avatar(userId: 'group', name: '?', isGroup: true, size: size);
    }
    if (sorted.length == 1) {
      return Avatar(
        userId: sorted[0].id,
        name: sorted[0].username,
        avatarBase64: sorted[0].avatarBase64,
        size: size,
      );
    }

    // 4명까지 표시. 5명+ 인 경우 마지막 칸에 +N
    final extra = sorted.length > 4 ? sorted.length - 3 : 0;
    final shown = sorted.take(extra > 0 ? 3 : 4).toList();

    return SizedBox(
      width: size + 4, height: size + 4,
      child: Padding(
        padding: const EdgeInsets.all(2),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(size * 0.32),
          child: Container(
            color: Colors.white,
            child: _buildLayout(shown, extra),
          ),
        ),
      ),
    );
  }

  /// 정렬 규칙: 방장(첫 멤버) → 나 → ONLINE → OFFLINE → 그 외
  List<User> _sortMembers(List<User> members, User? me) {
    if (members.length <= 1) return members;

    final hostId = members.first.id;
    final myId = me?.id;
    final list = members.toList();

    // 방장은 항상 0번 위치 고정
    final host = list.firstWhere((u) => u.id == hostId, orElse: () => list.first);

    final rest = list.where((u) => u.id != hostId).toList();
    rest.sort((a, b) {
      // 1. 본인 우선
      final aIsMe = myId != null && (a.id == 'me' || a.id == myId);
      final bIsMe = myId != null && (b.id == 'me' || b.id == myId);
      if (aIsMe && !bIsMe) return -1;
      if (!aIsMe && bIsMe) return 1;
      // 2. ONLINE 우선
      if (a.online && !b.online) return -1;
      if (!a.online && b.online) return 1;
      // 3. ID 순 (가입 순으로 안정 정렬)
      return a.id.compareTo(b.id);
    });

    return [host, ...rest];
  }

  Widget _buildLayout(List<User> shown, int extra) {
    if (shown.length == 2) {
      return Row(
        children: [
          Expanded(child: _tile(shown[0])),
          const SizedBox(width: 1),
          Expanded(child: _tile(shown[1])),
        ],
      );
    }
    if (shown.length == 3 && extra == 0) {
      // 3명 정확히 — 좌측 1명 + 우측 상하 2명
      return Row(
        children: [
          Expanded(child: _tile(shown[0])),
          const SizedBox(width: 1),
          Expanded(
            child: Column(
              children: [
                Expanded(child: _tile(shown[1])),
                const SizedBox(height: 1),
                Expanded(child: _tile(shown[2])),
              ],
            ),
          ),
        ],
      );
    }
    // 4명 또는 5명+ (3 + 더보기)
    return Column(
      children: [
        Expanded(
          child: Row(
            children: [
              Expanded(child: _tile(shown[0])),
              const SizedBox(width: 1),
              Expanded(child: _tile(shown[1])),
            ],
          ),
        ),
        const SizedBox(height: 1),
        Expanded(
          child: Row(
            children: [
              Expanded(child: _tile(shown[2])),
              const SizedBox(width: 1),
              Expanded(
                child: extra > 0
                  ? _moreTile(extra)
                  : (shown.length > 3 ? _tile(shown[3]) : Container(color: AppColors.bgTertiary)),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _tile(User user) {
    final bytes = _decode(user.avatarBase64);
    if (bytes != null) {
      return Image.memory(bytes,
        fit: BoxFit.cover,
        gaplessPlayback: true,
        errorBuilder: (_, __, ___) => _gradientTile(user),
      );
    }
    return _gradientTile(user);
  }

  Widget _gradientTile(User user) => Container(
    decoration: BoxDecoration(gradient: avatarGradientFor(user.id)),
    alignment: Alignment.center,
    child: Text(
      initialOf(user.username),
      style: TextStyle(
        color: Colors.white,
        fontSize: size * 0.22,
        fontWeight: FontWeight.w500,
      ),
    ),
  );

  Widget _moreTile(int extra) => Container(
    color: AppColors.bgTertiary,
    alignment: Alignment.center,
    child: Text(
      '+$extra',
      style: TextStyle(
        color: AppColors.text2,
        fontSize: size * 0.18,
        fontWeight: FontWeight.w500,
      ),
    ),
  );

  Uint8List? _decode(String? raw) {
    if (raw == null || raw.isEmpty) return null;
    final cleaned = raw.contains(',') ? raw.split(',').last : raw;
    try { return base64Decode(cleaned); } catch (_) { return null; }
  }
}
