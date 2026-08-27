// 경로: lib/features/notices/state/notices_state.dart
// 기능: 공지 상태 관리 + WS 'notice_published' 이벤트로 신규 공지 추가

import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/ws_dispatcher.dart';
import '../../../core/utils/app_logger.dart';
import '../../../models/notice.dart';
import '../data/notices_api.dart';

class NoticesState {
  final List<Notice> notices;
  final int unreadCount;
  final bool loading;
  const NoticesState({
    this.notices = const [],
    this.unreadCount = 0,
    this.loading = false,
  });

  NoticesState copyWith({List<Notice>? notices, int? unreadCount, bool? loading}) =>
    NoticesState(
      notices: notices ?? this.notices,
      unreadCount: unreadCount ?? this.unreadCount,
      loading: loading ?? this.loading,
    );
}

class NoticesNotifier extends StateNotifier<NoticesState> {
  NoticesNotifier(this._ref) : super(const NoticesState()) {
    _subscribeWs();
    _loadUnreadCount();
  }

  final Ref _ref;
  StreamSubscription<Map<String, dynamic>>? _sub;

  NoticesApi get _api => _ref.read(noticesApiProvider);

  void _subscribeWs() {
    _sub = _ref.read(wsDispatcherProvider).noticeStream.listen(_onEvent);
  }

  Future<void> _loadUnreadCount() async {
    try {
      state = state.copyWith(unreadCount: await _api.fetchUnreadCount());
    } catch (_) {}
  }

  Future<void> load({bool force = false}) async {
    if (state.notices.isNotEmpty && !force) return;
    state = state.copyWith(loading: true);
    try {
      state = state.copyWith(notices: await _api.fetchNotices(), loading: false);
    } catch (e) {
      AppLogger.e('공지 로드 실패', e);
      state = state.copyWith(loading: false);
    }
  }

  Future<void> markRead(String id) async {
    final wasUnread = state.notices.any((n) => n.id == id && !n.read);
    state = state.copyWith(
      notices: state.notices.map((n) => n.id == id ? n.copyWith(read: true) : n).toList(),
      unreadCount: wasUnread
          ? (state.unreadCount - 1).clamp(0, 9999)
          : state.unreadCount,
    );
    try {
      await _api.markRead(id);
    } catch (e) {
      AppLogger.w('공지 읽음 처리 실패: $e');
    }
  }

  void _onEvent(Map<String, dynamic> evt) {
    if (evt['type'] != 'notice_published') return;
    final notice = (evt['notice'] as Map?)?.cast<String, dynamic>();
    if (notice == null) return;
    final newNotice = Notice.fromApi(notice);
    state = state.copyWith(
      notices: [newNotice, ...state.notices.where((n) => n.id != newNotice.id)],
      unreadCount: state.unreadCount + 1,
    );
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }
}

final noticesProvider = StateNotifierProvider<NoticesNotifier, NoticesState>(
  (ref) => NoticesNotifier(ref),
);
