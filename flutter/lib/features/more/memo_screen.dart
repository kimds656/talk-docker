// 경로: lib/features/more/memo_screen.dart
// 기능: 메모 목록 + 검색 + 신규/수정 (실제 API)

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/memo.dart';
import '../../utils/date_format.dart';
import '../memos/state/memos_state.dart';

class MemoScreen extends ConsumerStatefulWidget {
  const MemoScreen({super.key});

  @override
  ConsumerState<MemoScreen> createState() => _MemoScreenState();
}

class _MemoScreenState extends ConsumerState<MemoScreen> {
  String _search = '';
  final _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(memosProvider.notifier).load();
      ref.read(memosProvider.notifier).loadFolders();
    });
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _showComposer({Memo? edit}) async {
    final titleCtrl = TextEditingController(text: edit?.title ?? '');
    final contentCtrl = TextEditingController(text: edit?.content ?? '');
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (_) => Padding(
        padding: EdgeInsets.only(
          left: 16, right: 16, top: 16,
          bottom: MediaQuery.of(context).viewInsets.bottom + 16,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 36, height: 4,
                decoration: BoxDecoration(
                  color: AppColors.border1, borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: titleCtrl, autofocus: edit == null,
              decoration: const InputDecoration(
                hintText: '제목', border: InputBorder.none,
              ),
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w500),
            ),
            const Divider(),
            TextField(
              controller: contentCtrl,
              maxLines: 6,
              decoration: const InputDecoration(
                hintText: '내용', border: InputBorder.none,
              ),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('취소'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  flex: 2,
                  child: ElevatedButton(
                    onPressed: () async {
                      try {
                        if (edit == null) {
                          await ref.read(memosProvider.notifier).create(
                            title: titleCtrl.text.trim(),
                            content: contentCtrl.text.trim(),
                          );
                        } else {
                          await ref.read(memosProvider.notifier).update(
                            id: edit.id,
                            title: titleCtrl.text.trim(),
                            content: contentCtrl.text.trim(),
                          );
                        }
                        if (mounted) Navigator.pop(context, true);
                      } catch (e) {
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text('저장 실패: $e')),
                          );
                        }
                      }
                    },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.primary,
                      foregroundColor: Colors.white,
                    ),
                    child: const Text('저장'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
    if (saved == true) {
      await ref.read(memosProvider.notifier).load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(memosProvider);
    final memos = _search.isEmpty
      ? state.memos
      : state.memos.where(
          (m) =>
              m.title.toLowerCase().contains(_search.toLowerCase()) ||
              m.content.toLowerCase().contains(_search.toLowerCase()),
        ).toList();

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new, size: 20),
          onPressed: () => context.pop(),
        ),
        title: const Text('메모', style: AppText.headerTitle),
        actions: [
          IconButton(
            icon: const Icon(Icons.add, size: 22),
            onPressed: () => _showComposer(),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
            child: TextField(
              controller: _searchCtrl,
              decoration: InputDecoration(
                hintText: '메모 검색',
                prefixIcon: const Icon(Icons.search, size: 18),
                isDense: true,
                suffixIcon: _search.isNotEmpty
                  ? IconButton(
                      icon: const Icon(Icons.cancel, size: 16),
                      onPressed: () {
                        _searchCtrl.clear();
                        setState(() => _search = '');
                      },
                    )
                  : null,
              ),
              onChanged: (v) => setState(() => _search = v.trim()),
            ),
          ),
          Expanded(
            child: state.loading && memos.isEmpty
              ? const Center(child: CircularProgressIndicator(strokeWidth: 2.5))
              : memos.isEmpty
                ? Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.note_alt_outlined, size: 48, color: AppColors.text3),
                        const SizedBox(height: 12),
                        Text(_search.isEmpty ? '메모가 없습니다' : '검색 결과 없음',
                          style: const TextStyle(color: AppColors.text3, fontSize: 13),
                        ),
                      ],
                    ),
                  )
                : RefreshIndicator(
                    onRefresh: () => ref.read(memosProvider.notifier).load(),
                    child: ListView.builder(
                      itemCount: memos.length,
                      itemBuilder: (_, i) {
                        final m = memos[i];
                        return InkWell(
                          onTap: () => _showComposer(edit: m),
                          onLongPress: () async {
                            final ok = await showDialog<bool>(
                              context: context,
                              builder: (_) => AlertDialog(
                                title: const Text('메모 삭제'),
                                content: Text('"${m.title}" 메모를 삭제하시겠습니까?'),
                                actions: [
                                  TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('취소')),
                                  TextButton(
                                    onPressed: () => Navigator.pop(context, true),
                                    style: TextButton.styleFrom(foregroundColor: AppColors.danger),
                                    child: const Text('삭제'),
                                  ),
                                ],
                              ),
                            );
                            if (ok == true) await ref.read(memosProvider.notifier).delete(m.id);
                          },
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                            decoration: const BoxDecoration(
                              border: Border(bottom: BorderSide(color: AppColors.divider, width: 0.5)),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    if (m.pinned) const Padding(
                                      padding: EdgeInsets.only(right: 4),
                                      child: Icon(Icons.push_pin, size: 12, color: AppColors.warning),
                                    ),
                                    Expanded(
                                      child: Text(m.title.isEmpty ? '(제목 없음)' : m.title,
                                        style: const TextStyle(
                                          fontSize: 14, fontWeight: FontWeight.w500,
                                          color: AppColors.text1,
                                        ),
                                      ),
                                    ),
                                    Text(AppDate.noteTime(m.updatedAt),
                                      style: const TextStyle(fontSize: 10, color: AppColors.text3),
                                    ),
                                  ],
                                ),
                                if (m.content.isNotEmpty) ...[
                                  const SizedBox(height: 4),
                                  Text(m.content,
                                    style: const TextStyle(fontSize: 12, color: AppColors.text2),
                                    maxLines: 2, overflow: TextOverflow.ellipsis,
                                  ),
                                ],
                                if (m.tags.isNotEmpty) ...[
                                  const SizedBox(height: 6),
                                  Wrap(
                                    spacing: 4,
                                    children: m.tags.take(3).map(
                                      (t) => Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                                        decoration: BoxDecoration(
                                          color: AppColors.bgTertiary,
                                          borderRadius: BorderRadius.circular(3),
                                        ),
                                        child: Text(
                                          '#$t',
                                          style: const TextStyle(fontSize: 10, color: AppColors.text2),
                                        ),
                                      ),
                                    ).toList(),
                                  ),
                                ],
                              ],
                            ),
                          ),
                        );
                      },
                    ),
                  ),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton(
        heroTag: 'fab-memo',
        onPressed: () => _showComposer(),
        backgroundColor: AppColors.primary,
        child: const Icon(Icons.edit, color: Colors.white),
      ),
    );
  }
}
