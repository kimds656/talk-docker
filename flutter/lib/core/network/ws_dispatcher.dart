// 경로: lib/core/network/ws_dispatcher.dart
// 기능: WebSocket 이벤트 디스패처
//   server.js 의 50+ 메시지 type 을 카테고리별 Stream 으로 분리하여
//   Riverpod Notifier 들이 각자 필요한 이벤트만 listen 할 수 있게 한다.
//
// 카테고리:
//   - chatStream      : message, msg_deleted, message_blocked, reaction_added/removed
//   - roomStream      : room_created/closed/renamed/invitation/accepted/status_changed/type_changed/host_changed
//   - memberStream    : member_joined/left/removed, room_member_joined, kicked
//   - userStream      : user_updated/blocked/unblocked/profile_updated/status_changed, online_users
//   - directStream    : direct, direct_request, direct_request_result, direct_request_cancelled, direct_status_changed
//   - callStream      : voice, video_signal, video_participants_update, call_accepted_sync, call_channel_update
//   - noticeStream    : notice_published
//   - noteStream      : note_read, note_unread_sync, note_cancelled
//   - notificationStream : missed_notifications, erp_alert, rec_saved, rec_share

import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../utils/app_logger.dart';
import 'ws_client.dart';

class WsDispatcher {
  WsDispatcher(this._ws) {
    _subscription = _ws.messageStream.listen(
      _onMessage,
      onError: (e) {
        AppLogger.e('WsDispatcher 에러', e);
      },
    );
  }

  final WsClient _ws;
  StreamSubscription<Map<String, dynamic>>? _subscription;

  // ── 카테고리별 broadcast 스트림 ─────────────────────────
  final _chat         = StreamController<Map<String, dynamic>>.broadcast();
  final _room         = StreamController<Map<String, dynamic>>.broadcast();
  final _member       = StreamController<Map<String, dynamic>>.broadcast();
  final _user         = StreamController<Map<String, dynamic>>.broadcast();
  final _direct       = StreamController<Map<String, dynamic>>.broadcast();
  final _call         = StreamController<Map<String, dynamic>>.broadcast();
  final _notice       = StreamController<Map<String, dynamic>>.broadcast();
  final _note         = StreamController<Map<String, dynamic>>.broadcast();
  final _notification = StreamController<Map<String, dynamic>>.broadcast();

  Stream<Map<String, dynamic>> get chatStream         => _chat.stream;
  Stream<Map<String, dynamic>> get roomStream         => _room.stream;
  Stream<Map<String, dynamic>> get memberStream       => _member.stream;
  Stream<Map<String, dynamic>> get userStream         => _user.stream;
  Stream<Map<String, dynamic>> get directStream       => _direct.stream;
  Stream<Map<String, dynamic>> get callStream         => _call.stream;
  Stream<Map<String, dynamic>> get noticeStream       => _notice.stream;
  Stream<Map<String, dynamic>> get noteStream         => _note.stream;
  Stream<Map<String, dynamic>> get notificationStream => _notification.stream;

  // ── 메시지 라우팅 ─────────────────────────────────────
  void _onMessage(Map<String, dynamic> msg) {
    final type = msg['type']?.toString();
    if (type == null) return;

    if (kVerboseWsLog) {
      AppLogger.d('WS event: $type');
    }

    switch (type) {
      // ── 채팅 / 메시지 ───────────────────────
      case 'message':
      case 'msg_deleted':
      case 'message_blocked':
      case 'message_reaction_added':
      case 'message_reaction_removed':
        _chat.add(msg);
        break;

      // ── 방 변경 ────────────────────────────
      case 'room_created':
      case 'room_closed':
      case 'room_renamed':
      case 'room_invitation':
      case 'room_accepted':
      case 'room_status_changed':
      case 'room_type_changed':
      case 'host_changed':
      case 'permissions_updated':
      case 'existing_room':
      case 'partner_joined':
        _room.add(msg);
        break;

      // ── 멤버 변경 ───────────────────────────
      case 'member_joined':
      case 'member_left':
      case 'member_removed':
      case 'room_member_joined':
      case 'kicked':
        _member.add(msg);
        break;

      // ── 사용자 ──────────────────────────────
      case 'user_updated':
      case 'user_blocked':
      case 'user_unblocked':
      case 'user_profile_updated':
      case 'user_status_changed':
      case 'online_users':
        _user.add(msg);
        break;

      // ── 1:1 요청 ─────────────────────────────
      case 'direct':
      case 'direct_request':
      case 'direct_request_result':
      case 'direct_request_cancelled':
      case 'direct_status_changed':
      case 'request_cancelled_ack':
        _direct.add(msg);
        break;

      // ── 통화 / 영상 ────────────────────────
      case 'voice':
      case 'video_signal':
      case 'video_participants_update':
      case 'call_accepted_sync':
      case 'call_channel_update':
        _call.add(msg);
        break;

      // ── 공지 ──────────────────────────────
      case 'notice_published':
        _notice.add(msg);
        break;

      // ── 쪽지 ──────────────────────────────
      case 'note_read':
      case 'note_unread_sync':
      case 'note_cancelled':
        _note.add(msg);
        break;

      // ── 알림 / 시스템 ──────────────────────
      case 'erp_alert':
      case 'missed_notifications':
      case 'rec_saved':
      case 'rec_share':
        _notification.add(msg);
        break;

      // 핸드셰이크는 ws_client 에서 처리됨 (auth_ok)
      default:
        AppLogger.w('미처리 WS 이벤트: $type');
    }
  }

  void dispose() {
    _subscription?.cancel();
    _chat.close();
    _room.close();
    _member.close();
    _user.close();
    _direct.close();
    _call.close();
    _notice.close();
    _note.close();
    _notification.close();
  }
}

/// 디버그 환경에서만 모든 WS 이벤트 로깅
const kVerboseWsLog = true;

// ────────────────────────────────────────────
// Riverpod Provider
// ────────────────────────────────────────────
final wsDispatcherProvider = Provider<WsDispatcher>((ref) {
  final ws = ref.watch(wsClientProvider);
  final dispatcher = WsDispatcher(ws);
  ref.onDispose(dispatcher.dispose);
  return dispatcher;
});
