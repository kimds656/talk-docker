// 경로: lib/features/memos/data/memos_api.dart
// 기능: 메모 / 폴더 / 태그 API
//   GET    /api/memos                       — 메모 목록 (?folderId=, ?tag=, ?search=)
//   POST   /api/memos                       — 메모 작성
//   GET    /api/memos/:id                   — 메모 상세
//   PATCH  /api/memos/:id                   — 메모 수정
//   DELETE /api/memos/:id                   — 메모 삭제
//   POST   /api/memos/:id/attachments       — 첨부파일 업로드
//   DELETE /api/memos/:id/attachments/:aid  — 첨부 삭제
//   GET/POST /api/memo-tags                 — 태그
//   GET/POST/PUT/DELETE /api/memo-folders   — 폴더

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';
import '../../../models/memo.dart';

class MemosApi {
  MemosApi(this._dio);
  final Dio _dio;

  Future<List<Memo>> fetchMemos({
    String? folderId,
    String? tag,
    String? search,
  }) async {
    final res = await _dio.get<List<dynamic>>(
      '/memos',
      queryParameters: {
        if (folderId != null) 'folderId': folderId,
        if (tag != null) 'tag': tag,
        if (search != null && search.isNotEmpty) 'search': search,
      },
    );
    return (res.data ?? const [])
        .map((e) => Memo.fromApi(e as Map<String, dynamic>))
        .toList();
  }

  Future<Memo> fetchMemo(String id) async {
    final res = await _dio.get<Map<String, dynamic>>('/memos/$id');
    return Memo.fromApi(res.data ?? const {});
  }

  Future<Memo> createMemo({
    required String title,
    required String content,
    String? folderId,
    List<String> tags = const [],
  }) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/memos',
      data: {
        'title': title,
        'content': content,
        if (folderId != null) 'folderId': folderId,
        if (tags.isNotEmpty) 'tags': tags,
      },
    );
    return Memo.fromApi(res.data ?? const {});
  }

  Future<Memo> updateMemo({
    required String id,
    String? title,
    String? content,
    String? folderId,
    List<String>? tags,
    bool? pinned,
  }) async {
    final res = await _dio.patch<Map<String, dynamic>>(
      '/memos/$id',
      data: {
        if (title != null) 'title': title,
        if (content != null) 'content': content,
        if (folderId != null) 'folderId': folderId,
        if (tags != null) 'tags': tags,
        if (pinned != null) 'isPinned': pinned,
      },
    );
    return Memo.fromApi(res.data ?? const {});
  }

  Future<void> deleteMemo(String id) async {
    await _dio.delete<void>('/memos/$id');
  }

  Future<MemoAttachment> addAttachment({
    required String memoId,
    required String filePath,
    required String fileName,
  }) async {
    final formData = FormData.fromMap({
      'file': await MultipartFile.fromFile(filePath, filename: fileName),
    });
    final res = await _dio.post<Map<String, dynamic>>(
      '/memos/$memoId/attachments',
      data: formData,
    );
    return MemoAttachment.fromMap(res.data ?? const {});
  }

  Future<void> deleteAttachment({
    required String memoId,
    required String attachmentId,
  }) async {
    await _dio.delete<void>('/memos/$memoId/attachments/$attachmentId');
  }

  // ── 폴더 ──────────────────────────────────────────
  Future<List<MemoFolder>> fetchFolders() async {
    final res = await _dio.get<List<dynamic>>('/memo-folders');
    return (res.data ?? const [])
        .map((e) => MemoFolder.fromApi(e as Map<String, dynamic>))
        .toList();
  }

  Future<MemoFolder> createFolder({required String name}) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/memo-folders',
      data: {'name': name},
    );
    return MemoFolder.fromApi(res.data ?? const {});
  }

  Future<void> renameFolder({
    required String id,
    required String name,
  }) async {
    await _dio.put<void>('/memo-folders/$id', data: {'name': name});
  }

  Future<void> deleteFolder(String id) async {
    await _dio.delete<void>('/memo-folders/$id');
  }

  // ── 태그 ──────────────────────────────────────────
  Future<List<MemoTag>> fetchTags() async {
    final res = await _dio.get<List<dynamic>>('/memo-tags');
    return (res.data ?? const [])
        .map((e) => MemoTag.fromApi(e as Map<String, dynamic>))
        .toList();
  }

  Future<void> createTag({required String name}) async {
    await _dio.post<void>('/memo-tags', data: {'name': name});
  }
}

final memosApiProvider = Provider<MemosApi>((ref) => MemosApi(ref.watch(dioProvider)));
