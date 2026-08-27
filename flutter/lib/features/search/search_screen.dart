// 경로: lib/features/search/search_screen.dart
// 기능: 통합 검색 — 메시지 / 메모 / 쪽지 한 화면에 표시
//   server.js: GET /api/search?q=...

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../utils/date_format.dart';
import 'data/search_api.dart';

enum SearchMode { friends, chats, all }

class SearchScreen extends ConsumerStatefulWidget {
  final SearchMode mode;
  const SearchScreen({super.key, this.mode = SearchMode.all});

  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  final _ctrl = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final results = _query.length >= 2
      ? ref.watch(searchResultsProvider(_query))
      : null;

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new, size: 20),
          onPressed: () => context.pop(),
        ),
        titleSpacing: 0,
        title: TextField(
          controller: _ctrl,
          autofocus: true,
          decoration: const InputDecoration(
            hintText: '메시지·메모·쪽지 검색',
            hintStyle: TextStyle(color: AppColors.text3, fontSize: 14),
            border: InputBorder.none,
            isDense: true,
          ),
          style: const TextStyle(fontSize: 14, color: AppColors.text1),
          onChanged: (v) => setState(() => _query = v.trim()),
          onSubmitted: (v) => setState(() => _query = v.trim()),
        ),
        actions: [
          if (_query.isNotEmpty)
            IconButton(
              icon: const Icon(Icons.cancel, size: 18, color: AppColors.text3),
              onPressed: () {
                _ctrl.clear();
                setState(() => _query = '');
              },
            ),
        ],
      ),
      body: _query.length < 2
        ? const Center(
            child: Text('2자 이상 입력하세요',
              style: TextStyle(color: AppColors.text3, fontSize: 13),
            ),
          )
        : results!.when(
            loading: () => const Center(child: CircularProgressIndicator(strokeWidth: 2.5)),
            error: (e, _) => Center(child: Text('검색 실패: $e', style: const TextStyle(color: AppColors.danger))),
            data: (r) {
              if (r.isEmpty) {
                return const Center(
                  child: Text('검색 결과가 없습니다',
                    style: TextStyle(color: AppColors.text3, fontSize: 13),
                  ),
                );
              }
              return ListView(
                children: [
                  if (r.messages.isNotEmpty) ...[
                    _sectionHeader('메시지', r.messages.length),
                    for (final hit in r.messages) _messageHit(hit),
                  ],
                  if (r.memos.isNotEmpty) ...[
                    _sectionHeader('메모', r.memos.length),
                    for (final hit in r.memos) _memoHit(hit),
                  ],
                  if (r.notes.isNotEmpty) ...[
                    _sectionHeader('쪽지', r.notes.length),
                    for (final hit in r.notes) _noteHit(hit),
                  ],
                ],
              );
            },
          ),
    );
  }

  Widget _sectionHeader(String label, int count) => Container(
    color: AppColors.bgSecondary,
    padding: const EdgeInsets.fromLTRB(16, 8, 16, 6),
    child: Row(
      children: [
        Text(label,
          style: const TextStyle(
            fontSize: 11, fontWeight: FontWeight.w600,
            color: AppColors.text2, letterSpacing: 0.3,
          ),
        ),
        const SizedBox(width: 6),
        Text('$count',
          style: const TextStyle(fontSize: 10, color: AppColors.text3),
        ),
      ],
    ),
  );

  Widget _messageHit(SearchHit hit) => InkWell(
    onTap: () {
      if (hit.roomId != null && hit.roomId!.isNotEmpty) {
        context.push('/chat/${hit.roomId}');
      }
    },
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.chat_bubble_outline, size: 14, color: AppColors.primary),
              const SizedBox(width: 6),
              Expanded(
                child: Text(hit.roomName ?? '',
                  style: AppText.itemTitle, overflow: TextOverflow.ellipsis,
                ),
              ),
              if (hit.createdAt != null)
                Text(AppDate.noteTime(hit.createdAt!),
                  style: const TextStyle(fontSize: 10, color: AppColors.text3),
                ),
            ],
          ),
          const SizedBox(height: 3),
          Text(
            '${hit.senderName ?? ''}: ${hit.snippet}',
            style: AppText.itemSub,
            maxLines: 2, overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    ),
  );

  Widget _memoHit(SearchHit hit) => InkWell(
    onTap: () => context.push('/memo'),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.note_alt_outlined, size: 14, color: AppColors.warning),
              const SizedBox(width: 6),
              Expanded(child: Text(hit.title, style: AppText.itemTitle)),
            ],
          ),
          const SizedBox(height: 3),
          Text(hit.snippet,
            style: AppText.itemSub, maxLines: 2, overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    ),
  );

  Widget _noteHit(SearchHit hit) => InkWell(
    onTap: () => context.push('/notes'),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.mail_outline, size: 14, color: AppColors.success),
              const SizedBox(width: 6),
              Expanded(child: Text(hit.title.isEmpty ? '(제목 없음)' : hit.title, style: AppText.itemTitle)),
              if (hit.createdAt != null)
                Text(AppDate.noteTime(hit.createdAt!),
                  style: const TextStyle(fontSize: 10, color: AppColors.text3),
                ),
            ],
          ),
          const SizedBox(height: 3),
          Text(
            '${hit.senderName ?? ''}: ${hit.snippet}',
            style: AppText.itemSub,
            maxLines: 2, overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    ),
  );
}
