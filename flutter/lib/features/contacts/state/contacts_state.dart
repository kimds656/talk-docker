// 주소록 상태 — 사용자 목록 + 검색 필터.

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/utils/app_logger.dart';
import '../data/contact_user_model.dart';
import '../data/contacts_api.dart';

class ContactsNotifier extends AsyncNotifier<List<ContactUser>> {
  late ContactsApi _api;

  @override
  Future<List<ContactUser>> build() async {
    _api = ref.read(contactsApiProvider);
    return _fetch();
  }

  Future<List<ContactUser>> _fetch() async {
    try {
      final users = await _api.fetchUsers();
      AppLogger.i('주소록 로드 — ${users.length}명');
      return users;
    } catch (e, st) {
      AppLogger.e('주소록 로드 실패', e, st);
      rethrow;
    }
  }

  Future<void> refresh() async {
    state = const AsyncValue.loading();
    state = await AsyncValue.guard(_fetch);
  }
}

final contactsProvider =
    AsyncNotifierProvider<ContactsNotifier, List<ContactUser>>(
      ContactsNotifier.new,
    );

/// 사용자 ID → ContactUser 인덱싱 — 방의 멤버 카테고리 판별 등에 사용
final usersByIdProvider = Provider<Map<String, ContactUser>>((ref) {
  final users = ref.watch(contactsProvider).valueOrNull ?? const [];
  return {for (final u in users) u.id: u};
});

/// 검색어 (StateProvider — 화면에서 setState 없이 갱신)
final contactSearchQueryProvider = StateProvider<String>((_) => '');

/// 검색어 + 사용자 목록 결합 — 화면에서 watch
final filteredContactsProvider = Provider<AsyncValue<List<ContactUser>>>((ref) {
  final users = ref.watch(contactsProvider);
  final q = ref.watch(contactSearchQueryProvider).trim().toLowerCase();
  return users.whenData((list) {
    if (q.isEmpty) return list;
    return list
        .where((u) => u.searchHaystack.contains(q))
        .toList(growable: false);
  });
});
