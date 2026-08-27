// 경로: lib/features/notifications/state/notifications_state.dart
// 기능: 알림 상태 + WS 'missed_notifications' / 'erp_alert' / 'rec_saved' / 'rec_share' 처리

import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/ws_dispatcher.dart';
import '../../../core/utils/app_logger.dart';
import '../../../models/app_notification.dart';
import '../data/notifications_api.dart';

class NotificationsNotifier extends StateNotifier<NotificationFeed> {
  NotificationsNotifier(this._ref) : super(const NotificationFeed()) {
    _subscribeWs();
  }

  final Ref _ref;
  StreamSubscription<Map<String, dynamic>>? _sub;
  NotificationsApi get _api => _ref.read(notificationsApiProvider);

  void _subscribeWs() {
    _sub = _ref.read(wsDispatcherProvider).notificationStream.listen(_onEvent);
  }

  Future<void> load({bool force = false}) async {
    if (state.items.isNotEmpty && !force) return;
    try {
      final feed = await _api.fetch();
      state = feed;
    } catch (e) {
      AppLogger.e('알림 로드 실패', e);
    }
  }

  Future<void> markRead(String id) async {
    final wasUnread = state.items.any((n) => n.id == id && !n.read);
    state = NotificationFeed(
      items: state.items.map((n) => n.id == id ? n.copyWith(read: true) : n).toList(),
      total: state.total,
      unread: wasUnread ? (state.unread - 1).clamp(0, 9999) : state.unread,
    );
    try {
      await _api.markRead(ids: [id]);
    } catch (e) {
      AppLogger.w('알림 읽음 처리 실패: $e');
    }
  }

  Future<void> markAllRead() async {
    state = NotificationFeed(
      items: state.items.map((n) => n.copyWith(read: true)).toList(),
      total: state.total,
      unread: 0,
    );
    try {
      await _api.markRead(all: true);
    } catch (e) {
      AppLogger.w('전체 알림 읽음 처리 실패: $e');
    }
  }

  Future<void> delete(String id) async {
    state = NotificationFeed(
      items: state.items.where((n) => n.id != id).toList(),
      total: (state.total - 1).clamp(0, 9999),
      unread: state.unread,
    );
    try {
      await _api.deleteAll(ids: [id]);
    } catch (e) {
      AppLogger.w('알림 삭제 실패: $e');
    }
  }

  void _onEvent(Map<String, dynamic> evt) {
    final type = evt['type']?.toString();

    // missed_notifications: { items: [...] } — 다중 알림 일괄 도착
    if (type == 'missed_notifications') {
      final items = (evt['items'] as List?) ?? const [];
      final mapped = items
          .whereType<Map>()
          .map((m) => AppNotification.fromApi(m.cast<String, dynamic>()))
          .toList();
      if (mapped.isEmpty) return;
      final existing = state.items.map((n) => n.id).toSet();
      final newOnes = mapped.where((n) => !existing.contains(n.id)).toList();
      state = NotificationFeed(
        items: [...newOnes, ...state.items],
        total: state.total + newOnes.length,
        unread: state.unread + newOnes.where((n) => !n.read).length,
      );
      return;
    }

    // erp_alert / rec_saved / rec_share 등 단건 알림 → AppNotification 으로 합성
    String? title;
    String? body;
    String? url;
    String typeKey = type ?? 'system';

    switch (type) {
      case 'erp_alert':
        title = (evt['title'] ?? 'ERP 알림').toString();
        body = (evt['message'] ?? evt['body'] ?? '').toString();
        break;
      case 'rec_saved':
        title = '녹화 저장 완료';
        body = (evt['fileName'] ?? evt['message'] ?? '').toString();
        url = '/recordings';
        break;
      case 'rec_share':
        title = '녹화 공유';
        body = '${evt['senderName'] ?? '누군가'}님이 녹화를 공유했습니다';
        url = (evt['url'] ?? '/recordings').toString();
        break;
      default:
        return;
    }

    final notif = AppNotification(
      id: 'ws-${DateTime.now().microsecondsSinceEpoch}',
      type: typeKey,
      title: title,
      body: body,
      url: url,
      read: false,
      createdAt: DateTime.now(),
    );
    state = NotificationFeed(
      items: [notif, ...state.items],
      total: state.total + 1,
      unread: state.unread + 1,
    );
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }
}

final notificationsProvider =
    StateNotifierProvider<NotificationsNotifier, NotificationFeed>(
  (ref) => NotificationsNotifier(ref),
);
