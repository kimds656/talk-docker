// 메시지 모델 — server.js GET /api/rooms/:roomId/messages 및 WS 'message' 이벤트 매핑.
// 이모지 반응은 WS 'message_reaction_added' / 'message_reaction_removed' 로 갱신됨.

class MessageReaction {
  const MessageReaction({required this.emoji, required this.userIds});

  /// "👍", "❤️" 등 16자 이내 이모지
  final String emoji;

  /// 이 이모지를 누른 사용자 ID 목록 (count = userIds.length)
  final List<String> userIds;

  int get count => userIds.length;
}

class Message {
  const Message({
    required this.id,
    required this.roomId,
    required this.senderId,
    required this.senderName,
    required this.type,
    required this.createdAt,
    this.content,
    this.senderTenantName,
    this.fileName,
    this.fileSize,
    this.fileUrl,
    this.channelId,
    this.reactions = const [],
  });

  final String id;
  final String roomId;
  final String senderId;
  final String senderName;
  final String type;
  final DateTime createdAt;

  final String? content;
  final String? senderTenantName;
  final String? fileName;
  final int? fileSize;
  final String? fileUrl;
  final String? channelId;

  final List<MessageReaction> reactions;

  bool get isSystem => type == 'system' ||
      type == 'video_invite' ||
      type == 'voice_invite' ||
      type == 'direct_accepted';
  bool get isText => type == 'text' || (type.isEmpty && content != null);
  bool get isImage => type == 'image';
  bool get isFile => type == 'file';
  bool get isVoice => type == 'voice';
  bool get hasAttachment => fileUrl != null && fileUrl!.isNotEmpty;

  factory Message.fromMap(Map<String, dynamic> m) {
    final created = m['createdAt'] ?? m['created_at'];
    return Message(
      id: (m['id'] ?? '').toString(),
      roomId: (m['roomId'] ?? m['room_id'] ?? '').toString(),
      senderId: (m['senderId'] ?? m['sender_id'] ?? '').toString(),
      senderName: (m['senderName'] ?? m['sender_name'] ?? '').toString(),
      type: (m['type'] ?? m['msg_type'] ?? 'text').toString(),
      content: m['content']?.toString(),
      senderTenantName:
          (m['senderTenantName'] ?? m['sender_tenant_name'])?.toString(),
      fileName: (m['fileName'] ?? m['file_name'])?.toString(),
      fileSize: m['fileSize'] is int
          ? m['fileSize'] as int
          : (m['file_size'] is int ? m['file_size'] as int : null),
      fileUrl: (m['fileUrl'] ?? m['file_url'])?.toString(),
      channelId: (m['channelId'] ?? m['channel_id'])?.toString(),
      createdAt: created != null
          ? DateTime.tryParse(created.toString())?.toLocal() ??
              DateTime.now()
          : DateTime.now(),
    );
  }

  /// 이모지 반응 추가 (이미 있으면 중복 추가 안 함)
  Message withReactionAdded(String emoji, String userId) {
    final updated = <MessageReaction>[];
    var found = false;
    for (final r in reactions) {
      if (r.emoji == emoji) {
        found = true;
        if (r.userIds.contains(userId)) {
          updated.add(r);
        } else {
          updated.add(
            MessageReaction(
              emoji: emoji,
              userIds: [...r.userIds, userId],
            ),
          );
        }
      } else {
        updated.add(r);
      }
    }
    if (!found) {
      updated.add(MessageReaction(emoji: emoji, userIds: [userId]));
    }
    return _copyWith(reactions: updated);
  }

  /// 이모지 반응 제거
  Message withReactionRemoved(String emoji, String userId) {
    final updated = <MessageReaction>[];
    for (final r in reactions) {
      if (r.emoji == emoji) {
        final filtered = r.userIds.where((u) => u != userId).toList();
        if (filtered.isNotEmpty) {
          updated.add(MessageReaction(emoji: emoji, userIds: filtered));
        }
        // 비어있으면 제거 (skip)
      } else {
        updated.add(r);
      }
    }
    return _copyWith(reactions: updated);
  }

  Message _copyWith({List<MessageReaction>? reactions}) {
    return Message(
      id: id,
      roomId: roomId,
      senderId: senderId,
      senderName: senderName,
      type: type,
      createdAt: createdAt,
      content: content,
      senderTenantName: senderTenantName,
      fileName: fileName,
      fileSize: fileSize,
      fileUrl: fileUrl,
      channelId: channelId,
      reactions: reactions ?? this.reactions,
    );
  }
}
