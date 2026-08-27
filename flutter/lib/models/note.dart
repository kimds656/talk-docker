// 경로: lib/models/note.dart
// 기능: 쪽지 모델 — server.js notes 테이블 매핑

class NoteAttachment {
  final String fileName;
  final int fileSize;
  final String url;
  const NoteAttachment({
    required this.fileName,
    required this.fileSize,
    required this.url,
  });

  factory NoteAttachment.fromMap(Map<String, dynamic> m) => NoteAttachment(
    fileName: (m['fileName'] ?? m['name'] ?? '').toString(),
    fileSize: m['fileSize'] is int
        ? m['fileSize'] as int
        : int.tryParse(m['fileSize']?.toString() ?? '') ?? 0,
    url: (m['url'] ?? '').toString(),
  );

  Map<String, dynamic> toMap() => {
    'fileName': fileName,
    'fileSize': fileSize,
    'url': url,
  };
}

class NoteRecipient {
  final String id;
  final String username;
  final bool isRead;
  final DateTime? readAt;
  const NoteRecipient({
    required this.id,
    required this.username,
    required this.isRead,
    this.readAt,
  });

  factory NoteRecipient.fromMap(Map<String, dynamic> m) => NoteRecipient(
    id: (m['id'] ?? '').toString(),
    username: (m['username'] ?? m['name'] ?? '').toString(),
    isRead: m['isRead'] == true,
    readAt: DateTime.tryParse((m['readAt'] ?? '').toString())?.toLocal(),
  );
}

class Note {
  final String id;
  final String senderId;
  final String senderName;
  final String? receiverId;
  final String? receiverName;
  final String subject;
  final String body;
  final List<NoteAttachment> attachments;
  final bool read;
  final bool starred;
  final DateTime sentAt;
  final List<NoteRecipient> recipients; // sent 쪽지의 다중 수신자

  const Note({
    required this.id,
    required this.senderId,
    required this.senderName,
    this.receiverId,
    this.receiverName,
    required this.subject,
    required this.body,
    this.attachments = const [],
    this.read = false,
    this.starred = false,
    required this.sentAt,
    this.recipients = const [],
  });

  // 화면 호환 alias
  String get title => subject;
  int get attachmentCount => attachments.length;

  factory Note.fromApi(Map<String, dynamic> m) {
    final attsRaw = m['attachments'];
    List<NoteAttachment> atts = const [];
    if (attsRaw is List) {
      atts = attsRaw
          .whereType<Map>()
          .map((e) => NoteAttachment.fromMap(e.cast<String, dynamic>()))
          .toList();
    }
    final recipsRaw = m['recipients'];
    List<NoteRecipient> recips = const [];
    if (recipsRaw is List) {
      recips = recipsRaw
          .whereType<Map>()
          .map((e) => NoteRecipient.fromMap(e.cast<String, dynamic>()))
          .toList();
    }
    return Note(
      id: (m['id'] ?? '').toString(),
      senderId: (m['senderId'] ?? m['sender_id'] ?? '').toString(),
      senderName: (m['senderName'] ?? m['sender_name'] ?? '').toString(),
      receiverId: (m['receiverId'] ?? m['receiver_id'])?.toString(),
      receiverName: (m['receiverName'] ?? m['receiver_name'])?.toString(),
      subject: (m['subject'] ?? '').toString(),
      body: (m['content'] ?? '').toString(),
      attachments: atts,
      read: (m['isRead'] ?? m['is_read']) == true,
      starred: (m['isStarred'] ?? m['is_starred']) == true,
      sentAt: DateTime.tryParse(
            (m['createdAt'] ?? m['created_at'] ?? '').toString(),
          )?.toLocal() ??
          DateTime.now(),
      recipients: recips,
    );
  }

  Note copyWith({bool? read, bool? starred}) => Note(
    id: id,
    senderId: senderId,
    senderName: senderName,
    receiverId: receiverId,
    receiverName: receiverName,
    subject: subject,
    body: body,
    attachments: attachments,
    read: read ?? this.read,
    starred: starred ?? this.starred,
    sentAt: sentAt,
    recipients: recipients,
  );
}
