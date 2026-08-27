// 경로: lib/models/chat_room.dart
// 기능: 채팅방 모델 (1:1 / 그룹)
//   status 값 (웹 InputBar.jsx 기준):
//     null          — 정상 대화 가능
//     'pre_request' — A가 아직 요청 전 (외부 테넌트, 배너: 요청 보내기)
//     'pending_sent'— A가 요청 발신 후 대기 (배너: 수락 대기 / 취소)
//     'pending'     — B가 요청 수신 후 대기 (배너: 수락 / 거절)
//     'request_cancelled' — A가 요청 취소, B가 뒤늦게 수락 시
//     'rejected'    — B가 거절 (배너: 재요청)
//     'closed'      — 한 쪽 나감 (배너: 재요청)
//     'blocked'     — 상대방이 나를 차단
//     'blocked_by_me' — 내가 상대방 차단

import 'user.dart';

enum RoomType { direct, group }

class ChatRoom {
  final String id;
  final RoomType type;
  final String name;
  final List<String> memberIds;
  final String? lastMessage;
  final DateTime? lastMessageAt;
  final int unreadCount;
  final bool favorite;
  final bool muted;
  final User? peer;
  final MemberType? roomTag;
  final String? status;
  final String? requesterName;  // pending (B측) — 요청자 이름
  final String? rejectedBy;     // rejected (A측) — 거절자 이름

  const ChatRoom({
    required this.id,
    required this.type,
    required this.name,
    required this.memberIds,
    this.lastMessage,
    this.lastMessageAt,
    this.unreadCount = 0,
    this.favorite = false,
    this.muted = false,
    this.peer,
    this.roomTag,
    this.status,
    this.requesterName,
    this.rejectedBy,
  });

  // ── status getter (웹 InputBar.jsx 의 roomStatus 비교와 동일) ──
  bool get isPending         => status == 'pending';
  bool get isPendingSent     => status == 'pending_sent';
  bool get isPreRequest      => status == 'pre_request';
  bool get isRequestCancelled=> status == 'request_cancelled';
  bool get isRejected        => status == 'rejected';
  bool get isClosed          => status == 'closed';
  bool get isBlocked         => status == 'blocked';
  bool get isBlockedByMe     => status == 'blocked_by_me';

  /// 입력창 비활성화 여부 (웹: isDisabled)
  bool get isInputDisabled =>
    isClosed || isBlocked || isBlockedByMe ||
    isPending || isPendingSent || isRequestCancelled ||
    isPreRequest || isRejected;

  ChatRoom copyWith({
    String? lastMessage,
    DateTime? lastMessageAt,
    int? unreadCount,
    bool? favorite,
    bool? muted,
    String? name,
    List<String>? memberIds,
    String? status,
    String? requesterName,
    String? rejectedBy,
    User? peer,
  }) => ChatRoom(
    id: id,
    type: type,
    name: name ?? this.name,
    memberIds: memberIds ?? this.memberIds,
    peer: peer ?? this.peer,
    roomTag: roomTag,
    lastMessage: lastMessage ?? this.lastMessage,
    lastMessageAt: lastMessageAt ?? this.lastMessageAt,
    unreadCount: unreadCount ?? this.unreadCount,
    favorite: favorite ?? this.favorite,
    muted: muted ?? this.muted,
    status: status,                     // null 허용 (status 초기화 가능)
    requesterName: requesterName ?? this.requesterName,
    rejectedBy: rejectedBy ?? this.rejectedBy,
  );

  factory ChatRoom.fromApi(Map<String, dynamic> m, {Map<String, User>? userById}) {
    final type = (m['type'] ?? 'direct').toString();
    final memberIds = ((m['members'] as List?) ?? const [])
        .map((e) => e.toString())
        .toList(growable: false);

    User? peer;
    MemberType? roomTag;
    if (type == 'direct' && userById != null) {
      final peerId = memberIds.firstWhere(
        (id) => id != 'me' && id != m['myId']?.toString(),
        orElse: () => memberIds.isNotEmpty ? memberIds.last : '',
      );
      peer = userById[peerId];
      roomTag = peer?.memberType;
    } else {
      final scope = (m['scope'] ?? m['tenantScope'])?.toString();
      roomTag = switch (scope) {
        'partner' => MemberType.partner,
        'erp'     => MemberType.erp,
        _         => MemberType.tenant,
      };
    }

    return ChatRoom(
      id:            (m['id'] ?? '').toString(),
      type:          type == 'group' ? RoomType.group : RoomType.direct,
      name:          (m['name'] ?? '').toString(),
      memberIds:     memberIds,
      lastMessage:   m['lastMessage']?.toString(),
      lastMessageAt: DateTime.tryParse(
        (m['lastMessageAt'] ?? m['last_message_at'] ?? '').toString(),
      )?.toLocal(),
      unreadCount: m['unreadCount'] is int
          ? m['unreadCount'] as int
          : (m['unread_count'] is int ? m['unread_count'] as int : 0),
      favorite:      m['favorite'] == true,
      muted:         m['muted'] == true,
      peer:          peer,
      roomTag:       roomTag,
      status:        m['status']?.toString(),
      requesterName: m['requesterName']?.toString(),
      rejectedBy:    m['rejectedBy']?.toString(),
    );
  }
}
