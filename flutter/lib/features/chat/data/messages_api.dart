// 경로: lib/features/chat/data/messages_api.dart
// 기능: 메시지 API — server.js
//   GET    /api/rooms/:roomId/messages          — 최근 100개 (서버 고정)
//   PUT    /api/rooms/:roomId/read              — 읽음 커서
//   DELETE /api/messages/:msgId                 — 본인 메시지 삭제 (broadcast: msg_deleted)
//   GET    /api/messages/:msgId/reactions       — 반응 목록
//   POST   /api/messages/:msgId/reactions       — 반응 추가 (broadcast)
//   DELETE /api/messages/:msgId/reactions/:emoji — 반응 제거 (broadcast)
//
// 메시지 송신은 WS — ws_client.dart 의 sendChatMessage() 사용

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';
import 'message_model.dart';

class MessagesApi {
  MessagesApi(this._dio);

  final Dio _dio;

  /// 방의 최근 메시지 — 100개 (서버 고정 한계)
  Future<List<Message>> fetchMessages(String roomId, {String? before}) async {
    final response = await _dio.get<List<dynamic>>(
      '/rooms/$roomId/messages',
      queryParameters: {
        if (before != null) 'before': before,
      },
    );
    return (response.data ?? const [])
        .map((e) => Message.fromMap(e as Map<String, dynamic>))
        .toList(growable: false);
  }

  /// 본인 메시지 삭제 — 서버는 모든 참여자에게 msg_deleted broadcast
  Future<void> deleteMessage(String messageId) async {
    await _dio.delete<void>('/messages/$messageId');
  }

  /// 메시지 반응 목록
  Future<List<Map<String, dynamic>>> fetchReactions(String messageId) async {
    final response = await _dio.get<List<dynamic>>(
      '/messages/$messageId/reactions',
    );
    return (response.data ?? const [])
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList(growable: false);
  }

  /// 반응 추가 — 서버는 message_reaction_added broadcast
  Future<void> addReaction(String messageId, String emoji) async {
    await _dio.post<void>(
      '/messages/$messageId/reactions',
      data: {'emoji': emoji},
    );
  }

  /// 반응 제거 — 서버는 message_reaction_removed broadcast
  Future<void> removeReaction(String messageId, String emoji) async {
    // emoji 가 URL 에 들어가므로 인코딩
    final encoded = Uri.encodeComponent(emoji);
    await _dio.delete<void>('/messages/$messageId/reactions/$encoded');
  }
}

final messagesApiProvider = Provider<MessagesApi>((ref) {
  return MessagesApi(ref.watch(dioProvider));
});
