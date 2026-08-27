// 경로: lib/features/notifications/data/notifications_api.dart
// 기능: 알림 API
//   GET    /api/notifications        — 목록 (?limit, ?offset) → { notifications, total, unread }
//   PUT    /api/notifications/read   — 읽음 (ids[] 또는 all=true)
//   DELETE /api/notifications        — 소프트 삭제 (ids[] 또는 all=true)

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';
import '../../../models/app_notification.dart';

class NotificationFeed {
  final List<AppNotification> items;
  final int total;
  final int unread;
  const NotificationFeed({
    this.items = const [],
    this.total = 0,
    this.unread = 0,
  });
}

class NotificationsApi {
  NotificationsApi(this._dio);
  final Dio _dio;

  Future<NotificationFeed> fetch({int limit = 30, int offset = 0}) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/notifications',
      queryParameters: {'limit': limit, 'offset': offset},
    );
    final data = res.data ?? const {};
    final list = ((data['notifications'] as List?) ?? const [])
        .map((e) => AppNotification.fromApi(e as Map<String, dynamic>))
        .toList();
    return NotificationFeed(
      items: list,
      total: data['total'] is int ? data['total'] as int : 0,
      unread: data['unread'] is int ? data['unread'] as int : 0,
    );
  }

  Future<void> markRead({List<String>? ids, bool all = false}) async {
    await _dio.put<void>(
      '/notifications/read',
      data: {
        if (ids != null && ids.isNotEmpty) 'ids': ids,
        if (all) 'all': true,
      },
    );
  }

  Future<void> deleteAll({List<String>? ids, bool all = false}) async {
    await _dio.delete<void>(
      '/notifications',
      data: {
        if (ids != null && ids.isNotEmpty) 'ids': ids,
        if (all) 'all': true,
      },
    );
  }
}

final notificationsApiProvider = Provider<NotificationsApi>(
  (ref) => NotificationsApi(ref.watch(dioProvider)),
);
