// 경로: lib/features/notes/state/notes_state.dart
// 기능: 쪽지 상태 (inbox/sent/starred + 안 읽은 카운트)
//   WS 이벤트:
//     - note_received (custom): 새 쪽지 도착 → unread+1, inbox 갱신 트리거
//     - note_read: 다른 디바이스에서 읽음 처리됨
//     - note_unread_sync: 안 읽은 카운트 동기화
//     - note_cancelled: 발신자가 쪽지 취소

import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/ws_dispatcher.dart';
import '../../../core/utils/app_logger.dart';
import '../../../models/note.dart';
import '../data/notes_api.dart';

class NoteFolders {
  final List<Note> inbox;
  final List<Note> sent;
  final List<Note> starred;
  final int unreadCount;
  final bool loading;

  const NoteFolders({
    this.inbox = const [],
    this.sent = const [],
    this.starred = const [],
    this.unreadCount = 0,
    this.loading = false,
  });

  NoteFolders copyWith({
    List<Note>? inbox,
    List<Note>? sent,
    List<Note>? starred,
    int? unreadCount,
    bool? loading,
  }) => NoteFolders(
    inbox: inbox ?? this.inbox,
    sent: sent ?? this.sent,
    starred: starred ?? this.starred,
    unreadCount: unreadCount ?? this.unreadCount,
    loading: loading ?? this.loading,
  );
}

class NotesNotifier extends StateNotifier<NoteFolders> {
  NotesNotifier(this._ref) : super(const NoteFolders()) {
    _subscribeWs();
    _loadUnreadCount();
  }

  final Ref _ref;
  StreamSubscription<Map<String, dynamic>>? _sub;

  NotesApi get _api => _ref.read(notesApiProvider);

  void _subscribeWs() {
    _sub = _ref.read(wsDispatcherProvider).noteStream.listen(_onEvent);
  }

  Future<void> _loadUnreadCount() async {
    try {
      final count = await _api.fetchUnreadCount();
      state = state.copyWith(unreadCount: count);
    } catch (_) {}
  }

  Future<void> loadInbox({bool force = false}) async {
    if (state.inbox.isNotEmpty && !force) return;
    state = state.copyWith(loading: true);
    try {
      final list = await _api.fetchInbox();
      state = state.copyWith(inbox: list, loading: false);
    } catch (e) {
      AppLogger.e('받은쪽지 로드 실패', e);
      state = state.copyWith(loading: false);
    }
  }

  Future<void> loadSent({bool force = false}) async {
    if (state.sent.isNotEmpty && !force) return;
    state = state.copyWith(loading: true);
    try {
      final list = await _api.fetchSent();
      state = state.copyWith(sent: list, loading: false);
    } catch (e) {
      AppLogger.e('보낸쪽지 로드 실패', e);
      state = state.copyWith(loading: false);
    }
  }

  Future<void> loadStarred({bool force = false}) async {
    state = state.copyWith(loading: true);
    try {
      final list = await _api.fetchStarred();
      state = state.copyWith(starred: list, loading: false);
    } catch (e) {
      AppLogger.e('별표쪽지 로드 실패', e);
      state = state.copyWith(loading: false);
    }
  }

  Future<NoteSendResult?> send({
    required List<String> receiverIds,
    required String content,
    String subject = '',
    List<NoteAttachment> attachments = const [],
  }) async {
    try {
      final result = await _api.sendNote(
        receiverIds: receiverIds,
        content: content,
        subject: subject,
        attachments: attachments,
      );
      // sent 폴더 갱신
      await loadSent(force: true);
      return result;
    } catch (e, st) {
      AppLogger.e('쪽지 발송 실패', e, st);
      rethrow;
    }
  }

  Future<void> markRead(String id) async {
    state = state.copyWith(
      inbox: state.inbox.map((n) => n.id == id ? n.copyWith(read: true) : n).toList(),
      unreadCount: (state.unreadCount - 1).clamp(0, 9999),
    );
    try {
      await _api.markRead(id);
    } catch (e) {
      AppLogger.w('쪽지 읽음 처리 실패: $e');
    }
  }

  Future<void> toggleStar(String id) async {
    state = state.copyWith(
      inbox: state.inbox.map((n) => n.id == id ? n.copyWith(starred: !n.starred) : n).toList(),
    );
    try {
      await _api.toggleStar(id);
      // starred 폴더는 다음 진입 시 새로고침
    } catch (e) {
      AppLogger.w('별표 토글 실패: $e');
    }
  }

  Future<void> delete(String id) async {
    state = state.copyWith(
      inbox: state.inbox.where((n) => n.id != id).toList(),
      sent: state.sent.where((n) => n.id != id).toList(),
    );
    try {
      await _api.deleteNote(id);
    } catch (e) {
      AppLogger.e('쪽지 삭제 실패', e);
    }
  }

  void _onEvent(Map<String, dynamic> evt) {
    switch (evt['type']) {
      case 'note_received':
        // 새 쪽지 도착 — unread 증가 + inbox 갱신 신호 (사용자가 쪽지 탭 진입 시 reload)
        final unread = evt['unreadCount'];
        if (unread is int) {
          state = state.copyWith(unreadCount: unread);
        } else {
          state = state.copyWith(unreadCount: state.unreadCount + 1);
        }
        // inbox 가 이미 로드되어 있으면 즉시 reload
        if (state.inbox.isNotEmpty) {
          loadInbox(force: true);
        }
        break;
      case 'note_read':
        // 다른 디바이스 / 발신자 측에서 읽음 처리됨
        final noteId = evt['noteId']?.toString();
        if (noteId != null) {
          state = state.copyWith(
            inbox: state.inbox.map((n) => n.id == noteId ? n.copyWith(read: true) : n).toList(),
            sent: state.sent.map((n) => n.id == noteId ? n.copyWith(read: true) : n).toList(),
          );
        }
        break;
      case 'note_unread_sync':
        final count = evt['unreadCount'];
        if (count is int) {
          state = state.copyWith(unreadCount: count);
        }
        break;
      case 'note_cancelled':
        final noteId = evt['noteId']?.toString();
        if (noteId != null) {
          state = state.copyWith(
            inbox: state.inbox.where((n) => n.id != noteId).toList(),
          );
        }
        break;
    }
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }
}

final notesProvider = StateNotifierProvider<NotesNotifier, NoteFolders>(
  (ref) => NotesNotifier(ref),
);

/// 단일 메시지 detail (lazy fetch)
final noteByIdProvider = FutureProvider.family<Note, String>((ref, id) async {
  return ref.read(notesApiProvider).fetchNote(id);
});
