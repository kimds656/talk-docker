// 경로: lib/features/memos/state/memos_state.dart
// 기능: 메모 / 폴더 / 태그 상태 관리

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/utils/app_logger.dart';
import '../../../models/memo.dart';
import '../data/memos_api.dart';

class MemosState {
  final List<Memo> memos;
  final List<MemoFolder> folders;
  final List<MemoTag> tags;
  final String? selectedFolderId;
  final String? selectedTag;
  final bool loading;

  const MemosState({
    this.memos = const [],
    this.folders = const [],
    this.tags = const [],
    this.selectedFolderId,
    this.selectedTag,
    this.loading = false,
  });

  MemosState copyWith({
    List<Memo>? memos,
    List<MemoFolder>? folders,
    List<MemoTag>? tags,
    String? selectedFolderId,
    String? selectedTag,
    bool? loading,
    bool clearFolder = false,
    bool clearTag = false,
  }) => MemosState(
    memos: memos ?? this.memos,
    folders: folders ?? this.folders,
    tags: tags ?? this.tags,
    selectedFolderId: clearFolder ? null : (selectedFolderId ?? this.selectedFolderId),
    selectedTag: clearTag ? null : (selectedTag ?? this.selectedTag),
    loading: loading ?? this.loading,
  );
}

class MemosNotifier extends StateNotifier<MemosState> {
  MemosNotifier(this._ref) : super(const MemosState());

  final Ref _ref;
  MemosApi get _api => _ref.read(memosApiProvider);

  Future<void> load({String? folderId, String? tag, String? search, bool keepFilter = false}) async {
    state = state.copyWith(loading: true);
    try {
      final memos = await _api.fetchMemos(folderId: folderId, tag: tag, search: search);
      state = state.copyWith(
        memos: memos,
        loading: false,
        selectedFolderId: keepFilter ? state.selectedFolderId : folderId,
        selectedTag: keepFilter ? state.selectedTag : tag,
        clearFolder: !keepFilter && folderId == null,
        clearTag: !keepFilter && tag == null,
      );
    } catch (e) {
      AppLogger.e('메모 로드 실패', e);
      state = state.copyWith(loading: false);
    }
  }

  Future<void> loadFolders() async {
    try {
      state = state.copyWith(folders: await _api.fetchFolders());
    } catch (e) {
      AppLogger.w('폴더 로드 실패: $e');
    }
  }

  Future<void> loadTags() async {
    try {
      state = state.copyWith(tags: await _api.fetchTags());
    } catch (e) {
      AppLogger.w('태그 로드 실패: $e');
    }
  }

  Future<Memo?> create({
    required String title,
    required String content,
    String? folderId,
    List<String> tags = const [],
  }) async {
    try {
      final memo = await _api.createMemo(
        title: title, content: content, folderId: folderId, tags: tags,
      );
      state = state.copyWith(memos: [memo, ...state.memos]);
      return memo;
    } catch (e, st) {
      AppLogger.e('메모 작성 실패', e, st);
      rethrow;
    }
  }

  Future<void> update({
    required String id,
    String? title,
    String? content,
    String? folderId,
    List<String>? tags,
    bool? pinned,
  }) async {
    try {
      final updated = await _api.updateMemo(
        id: id, title: title, content: content,
        folderId: folderId, tags: tags, pinned: pinned,
      );
      state = state.copyWith(
        memos: state.memos.map((m) => m.id == id ? updated : m).toList(),
      );
    } catch (e, st) {
      AppLogger.e('메모 수정 실패', e, st);
      rethrow;
    }
  }

  Future<void> delete(String id) async {
    state = state.copyWith(memos: state.memos.where((m) => m.id != id).toList());
    try {
      await _api.deleteMemo(id);
    } catch (e) {
      AppLogger.e('메모 삭제 실패', e);
    }
  }

  Future<MemoFolder?> createFolder(String name) async {
    try {
      final folder = await _api.createFolder(name: name);
      state = state.copyWith(folders: [...state.folders, folder]);
      return folder;
    } catch (e) {
      AppLogger.e('폴더 생성 실패', e);
      return null;
    }
  }

  Future<void> deleteFolder(String id) async {
    state = state.copyWith(folders: state.folders.where((f) => f.id != id).toList());
    try {
      await _api.deleteFolder(id);
    } catch (e) {
      AppLogger.e('폴더 삭제 실패', e);
    }
  }
}

final memosProvider = StateNotifierProvider<MemosNotifier, MemosState>(
  (ref) => MemosNotifier(ref),
);
