// 경로: lib/models/message.dart
// 기능: 메시지 모델 — text / file / image / call_record / system
//   - 화면용 모델 (mock + API 양쪽 지원)
//   - fromApi 어댑터로 server.js GET /api/rooms/:id/messages 및 WS 'message' 응답 변환

enum MessageType { text, image, file, callRecord, system }
enum CallKind     { voice, video }

class MessageReaction {
  final String emoji;
  final List<String> userIds;
  const MessageReaction(this.emoji, this.userIds);

  int get count => userIds.length;
}

class FileAttachment {
  final String name;
  final int sizeBytes;
  final String url;
  final String? mimeType;
  const FileAttachment({
    required this.name,
    required this.sizeBytes,
    required this.url,
    this.mimeType,
  });
}

class Message {
  final String id;
  final String roomId;
  final String senderId;
  final String? senderName;
  final MessageType type;
  final String? text;
  final FileAttachment? file;
  final String? imageUrl;
  final CallKind? callKind;
  final int? callDurationSec;
  final DateTime createdAt;
  final bool read;
  final List<MessageReaction> reactions;
  final Message? replyTo;
  final bool pinned;

  const Message({
    required this.id,
    required this.roomId,
    required this.senderId,
    this.senderName,
    required this.type,
    this.text,
    this.file,
    this.imageUrl,
    this.callKind,
    this.callDurationSec,
    required this.createdAt,
    this.read = false,
    this.reactions = const [],
    this.replyTo,
    this.pinned = false,
  });

  bool get isMine => senderId == 'me';
  bool get isSystem => type == MessageType.system;
  bool get isCallRecord => type == MessageType.callRecord;

  /// server.js GET /api/rooms/:id/messages 응답 → Message 변환
  /// API 응답:
  ///   { id, roomId, senderId, senderName, type ('text'|'image'|'file'|'system'|'voice_invite'|'video_invite'),
  ///     content, fileName, fileSize, fileUrl, createdAt, reactions: [{emoji, userIds}] }
  factory Message.fromApi(Map<String, dynamic> m, {String? myUserId}) {
    final senderId = (m['senderId'] ?? m['sender_id'] ?? '').toString();
    final apiType = (m['type'] ?? m['msg_type'] ?? 'text').toString();

    // type 매핑
    MessageType type;
    CallKind? callKind;
    switch (apiType) {
      case 'image':
        type = MessageType.image;
        break;
      case 'file':
        type = MessageType.file;
        break;
      case 'voice_invite':
      case 'voice':
        type = MessageType.callRecord;
        callKind = CallKind.voice;
        break;
      case 'video_invite':
      case 'video':
        type = MessageType.callRecord;
        callKind = CallKind.video;
        break;
      case 'system':
      case 'direct_accepted':
      case 'invitation_accepted':
        type = MessageType.system;
        break;
      default:
        type = MessageType.text;
    }

    final fileName = (m['fileName'] ?? m['file_name'])?.toString();
    final fileSize = m['fileSize'] is int
        ? m['fileSize'] as int
        : (m['file_size'] is int ? m['file_size'] as int : 0);
    final fileUrl = (m['fileUrl'] ?? m['file_url'])?.toString();

    final reactions = ((m['reactions'] as List?) ?? const [])
        .map((r) {
          final mr = (r as Map).cast<String, dynamic>();
          return MessageReaction(
            (mr['emoji'] ?? '').toString(),
            ((mr['userIds'] as List?) ?? const [])
                .map((u) => u.toString())
                .toList(growable: false),
          );
        })
        .toList(growable: false);

    return Message(
      id: (m['id'] ?? '').toString(),
      roomId: (m['roomId'] ?? m['room_id'] ?? '').toString(),
      senderId: myUserId != null && senderId == myUserId ? 'me' : senderId,
      senderName: (m['senderName'] ?? m['sender_name'])?.toString(),
      type: type,
      text: m['content']?.toString(),
      file: type == MessageType.file && fileUrl != null
          ? FileAttachment(
              name: fileName ?? 'file',
              sizeBytes: fileSize,
              url: fileUrl,
            )
          : null,
      imageUrl: type == MessageType.image ? fileUrl : null,
      callKind: callKind,
      createdAt: DateTime.tryParse(
            (m['createdAt'] ?? m['created_at'] ?? '').toString(),
          )?.toLocal() ??
          DateTime.now(),
      read: m['read'] == true,
      reactions: reactions,
    );
  }
}
