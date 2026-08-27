// 경로: lib/features/notices/data/notices_api.dart
// 기능: 공지사항 API
//   GET  /api/notices               — 목록 (활성 공지)
//   GET  /api/notices/unread-count  — 안 읽은 수
//   POST /api/notices/:id/read      — 읽음 표시

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';
import '../../../models/notice.dart';

class NoticesApi {
  NoticesApi(this._dio);
  final Dio _dio;

  Future<List<Notice>> fetchNotices() async {
    final res = await _dio.get<List<dynamic>>('/notices');
    return (res.data ?? const [])
        .map((e) => Notice.fromApi(e as Map<String, dynamic>))
        .toList();
  }

  Future<int> fetchUnreadCount() async {
    final res = await _dio.get<Map<String, dynamic>>('/notices/unread-count');
    final c = (res.data ?? const {})['count'];
    return c is int ? c : int.tryParse(c?.toString() ?? '') ?? 0;
  }

  Future<void> markRead(String id) async {
    await _dio.post<void>('/notices/$id/read');
  }
}

final noticesApiProvider = Provider<NoticesApi>(
  (ref) => NoticesApi(ref.watch(dioProvider)),
);
