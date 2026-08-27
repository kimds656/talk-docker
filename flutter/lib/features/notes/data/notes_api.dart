// 경로: lib/features/notes/data/notes_api.dart
// 기능: 쪽지 API
//   POST   /api/notes              — 쪽지 발송 (단건/다중)
//   GET    /api/notes/inbox        — 받은 쪽지함
//   GET    /api/notes/sent         — 보낸 쪽지함 (batch_id 그룹핑)
//   GET    /api/notes/starred      — 별표 쪽지
//   GET    /api/notes/:id          — 쪽지 상세
//   GET    /api/notes/unread-count — 안 읽은 쪽지 수
//   PUT    /api/notes/:id/read     — 읽음 표시
//   PUT    /api/notes/bulk-read    — 다중 읽음
//   PUT    /api/notes/:id/star     — 별표 토글
//   DELETE /api/notes/:id          — 쪽지 삭제 (소프트)

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';
import '../../../models/note.dart';

class NoteSendResult {
  final List<String> ids;
  final String? batchId;
  final int sent;
  final int blocked;
  final String? message;
  const NoteSendResult({
    required this.ids,
    this.batchId,
    required this.sent,
    required this.blocked,
    this.message,
  });
}

class NotesApi {
  NotesApi(this._dio);
  final Dio _dio;

  /// 쪽지 발송
  Future<NoteSendResult> sendNote({
    required List<String> receiverIds,
    required String content,
    String subject = '',
    List<NoteAttachment> attachments = const [],
  }) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/notes',
      data: {
        'receiverIds': receiverIds,
        'subject': subject,
        'content': content,
        if (attachments.isNotEmpty)
          'attachments': attachments.map((a) => a.toMap()).toList(),
      },
    );
    final data = res.data ?? const {};
    return NoteSendResult(
      ids: ((data['ids'] as List?) ?? const []).map((e) => e.toString()).toList(),
      batchId: data['batchId']?.toString(),
      sent: data['sent'] is int ? data['sent'] as int : 0,
      blocked: data['blocked'] is int ? data['blocked'] as int : 0,
      message: data['message']?.toString(),
    );
  }

  Future<List<Note>> fetchInbox({int page = 1}) async {
    final res = await _dio.get<List<dynamic>>(
      '/notes/inbox',
      queryParameters: {'page': page},
    );
    return (res.data ?? const [])
        .map((e) => Note.fromApi(e as Map<String, dynamic>))
        .toList();
  }

  Future<List<Note>> fetchSent({int page = 1}) async {
    final res = await _dio.get<List<dynamic>>(
      '/notes/sent',
      queryParameters: {'page': page},
    );
    return (res.data ?? const [])
        .map((e) => Note.fromApi(e as Map<String, dynamic>))
        .toList();
  }

  Future<List<Note>> fetchStarred() async {
    final res = await _dio.get<List<dynamic>>('/notes/starred');
    return (res.data ?? const [])
        .map((e) => Note.fromApi(e as Map<String, dynamic>))
        .toList();
  }

  Future<Note> fetchNote(String id) async {
    final res = await _dio.get<Map<String, dynamic>>('/notes/$id');
    return Note.fromApi(res.data ?? const {});
  }

  Future<int> fetchUnreadCount() async {
    final res = await _dio.get<Map<String, dynamic>>('/notes/unread-count');
    final data = res.data ?? const {};
    final count = data['count'] ?? data['unreadCount'] ?? 0;
    return count is int ? count : int.tryParse(count.toString()) ?? 0;
  }

  Future<void> markRead(String id) async {
    await _dio.put<void>('/notes/$id/read');
  }

  Future<void> bulkRead(List<String> ids) async {
    await _dio.put<void>('/notes/bulk-read', data: {'ids': ids});
  }

  Future<void> toggleStar(String id) async {
    await _dio.put<void>('/notes/$id/star');
  }

  Future<void> deleteNote(String id) async {
    await _dio.delete<void>('/notes/$id');
  }
}

final notesApiProvider = Provider<NotesApi>((ref) {
  return NotesApi(ref.watch(dioProvider));
});
