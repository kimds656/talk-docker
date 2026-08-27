// 경로: lib/models/memo.dart
// 기능: 메모 + 폴더 + 태그 모델 (server.js memos / memo_folders / memo_tags)

class Memo {
  final String id;
  final String title;
  final String content;
  final String? folderId;
  final String? folderName;
  final List<String> tags;
  final List<MemoAttachment> attachments;
  final DateTime createdAt;
  final DateTime updatedAt;
  final bool pinned;

  const Memo({
    required this.id,
    required this.title,
    required this.content,
    this.folderId,
    this.folderName,
    this.tags = const [],
    this.attachments = const [],
    required this.createdAt,
    required this.updatedAt,
    this.pinned = false,
  });

  factory Memo.fromApi(Map<String, dynamic> m) {
    final atts = (m['attachments'] as List?)
        ?.whereType<Map>()
        .map((e) => MemoAttachment.fromMap(e.cast<String, dynamic>()))
        .toList() ?? const <MemoAttachment>[];
    final tags = (m['tags'] as List?)?.map((e) => e.toString()).toList() ?? const <String>[];
    return Memo(
      id: (m['id'] ?? '').toString(),
      title: (m['title'] ?? '').toString(),
      content: (m['content'] ?? '').toString(),
      folderId: (m['folderId'] ?? m['folder_id'])?.toString(),
      folderName: (m['folderName'] ?? m['folder_name'])?.toString(),
      tags: tags,
      attachments: atts,
      createdAt: DateTime.tryParse((m['createdAt'] ?? m['created_at'] ?? '').toString())?.toLocal() ?? DateTime.now(),
      updatedAt: DateTime.tryParse((m['updatedAt'] ?? m['updated_at'] ?? '').toString())?.toLocal() ?? DateTime.now(),
      pinned: (m['isPinned'] ?? m['is_pinned']) == true,
    );
  }

  Memo copyWith({String? title, String? content, String? folderId, List<String>? tags, bool? pinned}) => Memo(
    id: id,
    title: title ?? this.title,
    content: content ?? this.content,
    folderId: folderId ?? this.folderId,
    folderName: folderName,
    tags: tags ?? this.tags,
    attachments: attachments,
    createdAt: createdAt,
    updatedAt: DateTime.now(),
    pinned: pinned ?? this.pinned,
  );
}

class MemoAttachment {
  final String id;
  final String fileName;
  final int fileSize;
  final String url;
  const MemoAttachment({
    required this.id,
    required this.fileName,
    required this.fileSize,
    required this.url,
  });

  factory MemoAttachment.fromMap(Map<String, dynamic> m) => MemoAttachment(
    id: (m['id'] ?? '').toString(),
    fileName: (m['fileName'] ?? m['file_name'] ?? '').toString(),
    fileSize: m['fileSize'] is int ? m['fileSize'] as int : 0,
    url: (m['url'] ?? '').toString(),
  );
}

class MemoFolder {
  final String id;
  final String name;
  final int memoCount;
  const MemoFolder({required this.id, required this.name, this.memoCount = 0});

  factory MemoFolder.fromApi(Map<String, dynamic> m) => MemoFolder(
    id: (m['id'] ?? '').toString(),
    name: (m['name'] ?? '').toString(),
    memoCount: m['memoCount'] is int ? m['memoCount'] as int : 0,
  );
}

class MemoTag {
  final String name;
  final int memoCount;
  const MemoTag({required this.name, this.memoCount = 0});

  factory MemoTag.fromApi(Map<String, dynamic> m) => MemoTag(
    name: (m['name'] ?? '').toString(),
    memoCount: m['memoCount'] is int ? m['memoCount'] as int : 0,
  );
}
