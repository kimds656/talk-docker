// 경로: lib/core/network/ws_client.dart
// 기능: WebSocket 매니저 — server.js WS 프로토콜 전체 지원
// 변경 (Phase 1A): 송신 메서드 다수 추가 (통화 신호, 반응 등)

import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import 'package:web_socket_channel/status.dart' as status;

import '../config/env.dart';
import '../storage/secure_storage_service.dart';
import '../utils/app_logger.dart';

enum WsConnectionState { disconnected, connecting, connected, reconnecting }

class WsClient {
  WsClient(this._storage);

  final SecureStorageService _storage;

  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _subscription;
  Timer? _heartbeatTimer;
  Timer? _reconnectTimer;
  bool _authed = false;
  bool _disposed = false;

  final _stateController = StreamController<WsConnectionState>.broadcast();
  final _messageController = StreamController<Map<String, dynamic>>.broadcast();

  Stream<WsConnectionState> get stateStream => _stateController.stream;
  Stream<Map<String, dynamic>> get messageStream => _messageController.stream;

  WsConnectionState _state = WsConnectionState.disconnected;
  WsConnectionState get state => _state;
  bool get isAuthed => _authed;

  void _setState(WsConnectionState s) {
    _state = s;
    if (!_stateController.isClosed) _stateController.add(s);
  }

  // ── 연결 + auth ─────────────────────────
  Future<void> connect() async {
    if (_disposed) return;
    if (_state == WsConnectionState.connected ||
        _state == WsConnectionState.connecting) {
      return;
    }

    final token = await _storage.getAccessToken();
    if (token == null || token.isEmpty) {
      AppLogger.w('WS 연결 보류: 토큰 없음');
      return;
    }

    _setState(WsConnectionState.connecting);

    try {
      _channel = WebSocketChannel.connect(Uri.parse(Env.wsUrl));
      await _channel!.ready;

      _subscription = _channel!.stream.listen(
        _onMessage,
        onError: _onError,
        onDone: _onDone,
        cancelOnError: true,
      );

      _rawSend({'type': 'auth', 'token': token});
      AppLogger.i('WS 연결 + auth 송신');
    } catch (e, st) {
      AppLogger.e('WS 연결 실패', e, st);
      _scheduleReconnect();
    }
  }

  // ── 일반 송신 (auth 통과 전엔 거부) ────────────────
  void send(Map<String, dynamic> data) {
    if (!_authed) {
      AppLogger.w('WS send 거부: 미인증 (state=$_state)');
      return;
    }
    _rawSend(data);
  }

  // ── 송신 헬퍼 ────────────────────────────

  /// 채팅 메시지 송신
  void sendChatMessage({
    required String roomId,
    required String content,
    String msgType = 'text',
    String? fileName,
    int? fileSize,
    String? fileUrl,
    String? replyToId,
  }) {
    send({
      'type': 'message',
      'roomId': roomId,
      'msgType': msgType,
      'content': content,
      if (fileName != null) 'fileName': fileName,
      if (fileSize != null) 'fileSize': fileSize,
      if (fileUrl != null) 'fileUrl': fileUrl,
      if (replyToId != null) 'replyToId': replyToId,
    });
  }

  /// 음성 통화 시그널 (offer/answer/candidate/end)
  void sendVoiceSignal({
    required String targetUserId,
    required String roomId,
    required Map<String, dynamic> payload,
  }) {
    send({
      'type': 'voice',
      'targetUserId': targetUserId,
      'roomId': roomId,
      'payload': payload,
    });
  }

  /// 영상 통화 시그널
  void sendVideoSignal({
    required String roomId,
    required Map<String, dynamic> payload,
    String? targetUserId,
  }) {
    send({
      'type': 'video_signal',
      'roomId': roomId,
      'payload': payload,
      if (targetUserId != null) 'targetUserId': targetUserId,
    });
  }

  void _rawSend(Map<String, dynamic> data) {
    try {
      _channel?.sink.add(jsonEncode(data));
    } catch (e) {
      AppLogger.e('WS rawSend 실패', e);
    }
  }

  // ── 메시지 수신 ────────────────────────────
  void _onMessage(dynamic raw) {
    try {
      final decoded = jsonDecode(raw as String) as Map<String, dynamic>;
      final type = decoded['type'];

      // pong 은 디버그 로그만 하고 dispatch 안 함
      if (type == 'pong') {
        return;
      }

      // auth_ok 처리
      if (type == 'auth_ok') {
        _authed = true;
        _setState(WsConnectionState.connected);
        _startHeartbeat();
        AppLogger.i('WS 인증 완료 — userId: ${decoded['userId']}');
        // auth_ok 는 dispatcher 에 안 보내도 됨 (state stream 으로 반영됨)
        return;
      }

      // 기타 메시지는 dispatcher 로 전달
      if (!_messageController.isClosed) {
        _messageController.add(decoded);
      }
    } catch (e) {
      AppLogger.w('WS 메시지 디코딩 실패: $raw');
    }
  }

  void _onError(Object error) {
    AppLogger.e('WS 에러', error);
    _authed = false;
    _scheduleReconnect();
  }

  void _onDone() {
    AppLogger.w('WS 연결 종료');
    _authed = false;
    _scheduleReconnect();
  }

  // ── 하트비트 ──────────────────────────────
  void _startHeartbeat() {
    _heartbeatTimer?.cancel();
    _heartbeatTimer = Timer.periodic(Env.wsHeartbeatInterval, (_) {
      _rawSend({'type': 'ping', 'ts': DateTime.now().millisecondsSinceEpoch});
    });
  }

  // ── 재연결 ────────────────────────────────
  void _scheduleReconnect() {
    if (_disposed) return;
    _heartbeatTimer?.cancel();
    _setState(WsConnectionState.reconnecting);
    _reconnectTimer?.cancel();
    _reconnectTimer = Timer(Env.wsReconnectDelay, () {
      AppLogger.i('WS 재연결 시도...');
      connect();
    });
  }

  // ── 종료 ──────────────────────────────────
  Future<void> disconnect() async {
    _heartbeatTimer?.cancel();
    _reconnectTimer?.cancel();
    _authed = false;
    await _subscription?.cancel();
    await _channel?.sink.close(status.normalClosure);
    _channel = null;
    _subscription = null;
    _setState(WsConnectionState.disconnected);
    AppLogger.i('WS 종료');
  }

  void dispose() {
    _disposed = true;
    disconnect();
    _stateController.close();
    _messageController.close();
  }
}

final wsClientProvider = Provider<WsClient>((ref) {
  final storage = ref.watch(secureStorageProvider);
  final client = WsClient(storage);
  ref.onDispose(client.dispose);
  return client;
});
