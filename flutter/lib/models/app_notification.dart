// 경로: lib/models/app_notification.dart
// 기능: 알림 모델 (server.js user_notifications 테이블)

class AppNotification {
  final String id;
  final String type;       // 'note' | 'invite' | 'mention' | 'system' 등
  final String title;
  final String body;
  final String? url;       // 탭 시 이동할 경로 (예: /chat/r1)
  final String? iconUrl;
  final bool read;
  final DateTime createdAt;

  const AppNotification({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    this.url,
    this.iconUrl,
    required this.read,
    required this.createdAt,
  });

  factory AppNotification.fromApi(Map<String, dynamic> m) => AppNotification(
    id: (m['id'] ?? '').toString(),
    type: (m['type'] ?? 'system').toString(),
    title: (m['title'] ?? '').toString(),
    body: (m['body'] ?? m['content'] ?? '').toString(),
    url: m['url']?.toString(),
    iconUrl: (m['iconUrl'] ?? m['icon_url'])?.toString(),
    read: (m['isRead'] ?? m['is_read']) == true,
    createdAt: DateTime.tryParse(
          (m['createdAt'] ?? m['created_at'] ?? '').toString(),
        )?.toLocal() ??
        DateTime.now(),
  );

  AppNotification copyWith({bool? read}) => AppNotification(
    id: id, type: type, title: title, body: body, url: url, iconUrl: iconUrl,
    read: read ?? this.read,
    createdAt: createdAt,
  );
}
