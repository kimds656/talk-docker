// 경로: lib/models/notice.dart
// 기능: 공지사항 모델

class Notice {
  final String id;
  final String title;
  final String content;
  final bool pinned;
  final int priority;
  final String? authorName;
  final String scope; // 'all' | 'tenant'
  final bool read;
  final DateTime? startAt;
  final DateTime? endAt;
  final DateTime createdAt;
  final DateTime? updatedAt;

  const Notice({
    required this.id,
    required this.title,
    required this.content,
    this.pinned = false,
    this.priority = 0,
    this.authorName,
    this.scope = 'all',
    this.read = false,
    this.startAt,
    this.endAt,
    required this.createdAt,
    this.updatedAt,
  });

  factory Notice.fromApi(Map<String, dynamic> m) => Notice(
    id: (m['id'] ?? '').toString(),
    title: (m['title'] ?? '').toString(),
    content: (m['content'] ?? '').toString(),
    pinned: (m['isPinned'] ?? m['is_pinned']) == true,
    priority: m['priority'] is int ? m['priority'] as int : 0,
    authorName: (m['authorName'] ?? m['author_name'])?.toString(),
    scope: (m['scope'] ?? 'all').toString(),
    read: (m['isRead'] ?? m['is_read']) == true,
    startAt: DateTime.tryParse((m['startAt'] ?? m['start_at'] ?? '').toString())?.toLocal(),
    endAt: DateTime.tryParse((m['endAt'] ?? m['end_at'] ?? '').toString())?.toLocal(),
    createdAt: DateTime.tryParse((m['createdAt'] ?? m['created_at'] ?? '').toString())?.toLocal() ?? DateTime.now(),
    updatedAt: DateTime.tryParse((m['updatedAt'] ?? m['updated_at'] ?? '').toString())?.toLocal(),
  );

  Notice copyWith({bool? read}) => Notice(
    id: id,
    title: title,
    content: content,
    pinned: pinned,
    priority: priority,
    authorName: authorName,
    scope: scope,
    read: read ?? this.read,
    startAt: startAt,
    endAt: endAt,
    createdAt: createdAt,
    updatedAt: updatedAt,
  );
}
