// 경로: lib/features/search/data/search_api.dart
// 기능: 통합 검색
//   GET /api/search?q={keyword}  → { messages, memos, notes }

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';

class SearchHit {
  final String type; // 'message' | 'memo' | 'note'
  final String id;
  final String title;
  final String snippet;
  final String? roomId;
  final String? roomName;
  final String? senderName;
  final DateTime? createdAt;

  const SearchHit({
    required this.type,
    required this.id,
    required this.title,
    required this.snippet,
    this.roomId,
    this.roomName,
    this.senderName,
    this.createdAt,
  });
}

class SearchResults {
  final List<SearchHit> messages;
  final List<SearchHit> memos;
  final List<SearchHit> notes;
  const SearchResults({
    this.messages = const [],
    this.memos = const [],
    this.notes = const [],
  });

  bool get isEmpty => messages.isEmpty && memos.isEmpty && notes.isEmpty;
  int get total => messages.length + memos.length + notes.length;
}

class SearchApi {
  SearchApi(this._dio);
  final Dio _dio;

  Future<SearchResults> search(String query) async {
    if (query.trim().isEmpty) return const SearchResults();
    final res = await _dio.get<Map<String, dynamic>>(
      '/search',
      queryParameters: {'q': query.trim()},
    );
    final data = res.data ?? const {};

    final messages = ((data['messages'] as List?) ?? const [])
        .map((e) {
          final m = (e as Map).cast<String, dynamic>();
          return SearchHit(
            type: 'message',
            id: (m['id'] ?? '').toString(),
            title: (m['roomName'] ?? '').toString(),
            snippet: (m['content'] ?? '').toString(),
            roomId: (m['roomId'] ?? '').toString(),
            roomName: (m['roomName'] ?? '').toString(),
            senderName: (m['senderName'] ?? '').toString(),
            createdAt: DateTime.tryParse((m['createdAt'] ?? '').toString())?.toLocal(),
          );
        })
        .toList();

    final memos = ((data['memos'] as List?) ?? const [])
        .map((e) {
          final m = (e as Map).cast<String, dynamic>();
          return SearchHit(
            type: 'memo',
            id: (m['id'] ?? '').toString(),
            title: (m['title'] ?? '').toString(),
            snippet: (m['content'] ?? '').toString(),
            createdAt: DateTime.tryParse((m['updatedAt'] ?? '').toString())?.toLocal(),
          );
        })
        .toList();

    final notes = ((data['notes'] as List?) ?? const [])
        .map((e) {
          final m = (e as Map).cast<String, dynamic>();
          return SearchHit(
            type: 'note',
            id: (m['id'] ?? '').toString(),
            title: (m['subject'] ?? '').toString(),
            snippet: (m['content'] ?? '').toString(),
            senderName: (m['senderName'] ?? '').toString(),
            createdAt: DateTime.tryParse((m['createdAt'] ?? '').toString())?.toLocal(),
          );
        })
        .toList();

    return SearchResults(messages: messages, memos: memos, notes: notes);
  }
}

final searchApiProvider = Provider<SearchApi>((ref) => SearchApi(ref.watch(dioProvider)));

/// 검색 결과 — query string 으로 family
final searchResultsProvider =
    FutureProvider.family<SearchResults, String>((ref, query) async {
  if (query.trim().length < 2) return const SearchResults();
  return ref.read(searchApiProvider).search(query);
});
