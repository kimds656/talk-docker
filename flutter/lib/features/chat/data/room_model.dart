// 경로: lib/features/chat/data/room_model.dart
// 기능: 방 모델 — server.js GET /api/rooms 응답 매핑
// 변경 (Phase 1A): copyWith / copyWithMembers / copyWithLastMessage 추가

class Room {
  const Room({
    required this.id,
    required this.type,
    required this.name,
    required this.members,
    this.tenantName,
    this.status,
    this.requesterName,
    this.isBotRoom = false,
    this.createdAt,
    this.lastMessage,
    this.lastMessageAt,
    this.hostId,
    this.scope = 'tenant',
    this.favorite = false,
    this.muted = false,
  });

  final String id;
  final String type; // 'direct' | 'group'
  final String name;
  final List<String> members;
  final String? tenantName;
  final String? status; // 'pending' | 'rejected' | 'closed' | 'pending_sent' | null
  final String? requesterName;
  final bool isBotRoom;
  final DateTime? createdAt;
  final String? lastMessage;
  final DateTime? lastMessageAt;
  final String? hostId; // 방장 userId (null 이면 members.first 가 방장)
  final String scope;   // 'tenant' | 'erp' | 'partner'
  final bool favorite;
  final bool muted;

  bool get isDirect => type == 'direct';
  bool get isGroup => type == 'group';
  bool get isPending => status == 'pending' || status == 'pending_sent';
  bool get isRejected => status == 'rejected';
  bool get isClosed => status == 'closed';

  /// 1:1 방의 상대방 ID (본인 제외)
  String? peerOf(String myId) {
    if (!isDirect) return null;
    return members.firstWhere(
      (id) => id != myId,
      orElse: () => '',
    );
  }

  Room copyWith({
    String? name,
    List<String>? members,
    String? status,
    String? lastMessage,
    DateTime? lastMessageAt,
    String? hostId,
    bool? favorite,
    bool? muted,
  }) =>
      Room(
        id: id,
        type: type,
        name: name ?? this.name,
        members: members ?? this.members,
        tenantName: tenantName,
        status: status ?? this.status,
        requesterName: requesterName,
        isBotRoom: isBotRoom,
        createdAt: createdAt,
        lastMessage: lastMessage ?? this.lastMessage,
        lastMessageAt: lastMessageAt ?? this.lastMessageAt,
        hostId: hostId ?? this.hostId,
        scope: scope,
        favorite: favorite ?? this.favorite,
        muted: muted ?? this.muted,
      );

  Room copyWithMembers(List<String> newMembers) => copyWith(members: newMembers);

  Room copyWithLastMessage(String preview, DateTime ts) =>
      copyWith(lastMessage: preview, lastMessageAt: ts);

  factory Room.fromMap(Map<String, dynamic> m) {
    DateTime? parseDate(dynamic v) {
      if (v == null) return null;
      return DateTime.tryParse('$v')?.toLocal();
    }

    return Room(
      id: '${m['id'] ?? ''}',
      type: '${m['type'] ?? 'direct'}',
      name: '${m['name'] ?? ''}',
      members: ((m['members'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(growable: false),
      tenantName: m['tenantName']?.toString() ?? m['tenant_name']?.toString(),
      status: m['status']?.toString(),
      requesterName:
          m['requesterName']?.toString() ?? m['requester_name']?.toString(),
      isBotRoom: m['isBotRoom'] == true || m['is_bot_room'] == true,
      createdAt: parseDate(m['created_at'] ?? m['createdAt']),
      lastMessage:
          m['lastMessage']?.toString() ?? m['last_message']?.toString(),
      lastMessageAt: parseDate(m['lastMessageAt'] ?? m['last_message_at']),
      hostId: m['hostId']?.toString() ?? m['host_id']?.toString(),
      scope: '${m['scope'] ?? 'tenant'}',
      favorite: m['favorite'] == true || m['is_favorite'] == true,
      muted: m['muted'] == true || m['is_muted'] == true,
    );
  }
}
