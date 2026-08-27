// 경로: lib/providers/direct_requests_provider.dart
// 기능: 외부 테넌트 1:1 채팅 요청 목록 관리
//   웹: useStore.pendingDirectRequests + useWebSocket 의 direct_request 처리
//
// 이벤트 흐름:
//   WS missed_notifications.pendingDirectRequests → 앱 시작 시 기존 요청 로드
//   WS direct_request                             → 새 요청 추가 + OS 알림
//   WS direct_request_cancelled                   → 요청 제거
//   수락: PUT /api/direct-requests/respond { requesterId, action:'accept' }
//   거절: PUT /api/direct-requests/respond { requesterId, action:'reject' }

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/network/dio_client.dart';
import '../core/network/ws_dispatcher.dart';
import '../core/utils/app_logger.dart';
import '../models/direct_request.dart';

// ── Provider ──────────────────────────────────────────────────
final pendingDirectRequestsProvider =
    StateNotifierProvider<PendingDirectRequestsNotifier, List<PendingDirectRequest>>(
  (ref) => PendingDirectRequestsNotifier(ref),
);

// ── Notifier ──────────────────────────────────────────────────
class PendingDirectRequestsNotifier
    extends StateNotifier<List<PendingDirectRequest>> {
  PendingDirectRequestsNotifier(this._ref) : super(const []) {
    _subscribeWs();
  }

  final Ref _ref;

  // ── WS 이벤트 구독 ───────────────────────────────────────────
  void _subscribeWs() {
    final dispatcher = _ref.read(wsDispatcherProvider);
    // directStream 에서 direct_request, direct_request_cancelled 처리
    dispatcher.directStream.listen(_onDirectEvent);
    // notificationStream 에서 missed_notifications 의 pendingDirectRequests 로드
    dispatcher.notificationStream.listen(_onNotificationEvent);
  }

  void _onDirectEvent(Map<String, dynamic> evt) {
    final type = evt['type']?.toString();
    switch (type) {
      case 'direct_request':
        // 새 요청 수신 (B측)
        // 웹: pendingDirectRequests 에 추가
        final req = evt['request'] as Map?;
        if (req == null) return;
        final dr = PendingDirectRequest.fromMap(req.cast<String, dynamic>());
        // 중복 방지
        if (state.any((r) => r.requesterId == dr.requesterId)) return;
        state = [...state, dr];
        AppLogger.i('1:1 대화 요청 수신: ${dr.requesterName} (${dr.requesterTenant})');
        break;

      case 'direct_request_cancelled':
        final rid = evt['requesterId']?.toString();
        if (rid != null) {
          state = state.where((r) => r.requesterId != rid).toList();
        }
        break;

      case 'direct_status_changed':
      case 'direct_request_result':
        // 내가 수락/거절한 결과 — 목록에서 제거
        final rid = (evt['requesterId'] ?? evt['targetId'])?.toString();
        if (rid != null) {
          state = state.where((r) => r.requesterId != rid).toList();
        }
        break;
    }
  }

  void _onNotificationEvent(Map<String, dynamic> evt) {
    if (evt['type']?.toString() != 'missed_notifications') return;
    // 앱 시작 시 미처리된 요청 목록 로드
    // 웹: data.pendingDirectRequests || []
    final pendingList = evt['pendingDirectRequests'] as List?;
    if (pendingList == null || pendingList.isEmpty) return;
    final reqs = pendingList
        .whereType<Map>()
        .map((m) => PendingDirectRequest.fromMap(m.cast<String, dynamic>()))
        .toList();
    AppLogger.i('기존 1:1 요청 ${reqs.length}건 로드');
    state = reqs;
  }

  // ── 수락 ─────────────────────────────────────────────────────
  // 웹: directRequestAPI.respond(requesterId, 'accept')
  Future<void> accept(String requesterId) async {
    try {
      final dio = _ref.read(dioProvider);
      await dio.put(
        '/direct-requests/respond',
        data: {
          'requesterId': requesterId,
          'action': 'accept',
        },
      );
      // 목록에서 제거 (서버 WS 이벤트로도 제거되지만 즉시 UI 업데이트)
      state = state.where((r) => r.requesterId != requesterId).toList();
    } catch (e, st) {
      AppLogger.e('대화 요청 수락 실패', e, st);
      rethrow;
    }
  }

  // ── 거절 ─────────────────────────────────────────────────────
  // 웹: directRequestAPI.respond(requesterId, 'reject')
  Future<void> reject(String requesterId) async {
    try {
      final dio = _ref.read(dioProvider);
      await dio.put(
        '/direct-requests/respond',
        data: {
          'requesterId': requesterId,
          'action': 'reject',
        },
      );
      state = state.where((r) => r.requesterId != requesterId).toList();
    } catch (e, st) {
      AppLogger.e('대화 요청 거절 실패', e, st);
      rethrow;
    }
  }

  // ── 수동 목록 설정 (초기 로드 등) ────────────────────────────
  void setRequests(List<PendingDirectRequest> reqs) {
    state = reqs;
  }

  void clear() {
    state = const [];
  }
}
