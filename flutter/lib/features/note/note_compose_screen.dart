// 경로: lib/features/note/note_compose_screen.dart
// 기능: 쪽지 작성 — 실제 API (POST /api/notes)

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/user.dart';
import '../../providers/chat_provider.dart';
import '../../widgets/avatar.dart';
import '../../widgets/tenant_badge.dart';
import '../notes/state/notes_state.dart';

class NoteComposeScreen extends ConsumerStatefulWidget {
  const NoteComposeScreen({super.key});

  @override
  ConsumerState<NoteComposeScreen> createState() => _NoteComposeScreenState();
}

class _NoteComposeScreenState extends ConsumerState<NoteComposeScreen> {
  final _subject = TextEditingController();
  final _content = TextEditingController();
  final List<User> _recipients = [];
  bool _sending = false;

  @override
  void dispose() {
    _subject.dispose();
    _content.dispose();
    super.dispose();
  }

  Future<void> _pickRecipients() async {
    final users = ref.read(usersProvider);
    if (users.isEmpty) {
      await ref.read(usersProvider.notifier).load();
      if (!mounted) return;
    }
    final result = await showModalBottomSheet<List<User>>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (_) => _RecipientPickerSheet(initial: _recipients.toList()),
    );
    if (result != null) {
      setState(() {
        _recipients
          ..clear()
          ..addAll(result);
      });
    }
  }

  Future<void> _send() async {
    if (_recipients.isEmpty) {
      _toast('받는 사람을 선택하세요');
      return;
    }
    if (_content.text.trim().isEmpty) {
      _toast('내용을 입력하세요');
      return;
    }
    setState(() => _sending = true);
    try {
      final result = await ref.read(notesProvider.notifier).send(
        receiverIds: _recipients.map((u) => u.id).toList(),
        content: _content.text.trim(),
        subject: _subject.text.trim(),
      );
      if (!mounted) return;
      _toast(result?.message ?? '${_recipients.length}명에게 발송되었습니다');
      context.pop();
    } on DioException catch (e) {
      if (mounted) _toast('발송 실패: ${(e.response?.data is Map ? (e.response!.data as Map)['error'] : null) ?? e.message}');
    } catch (e) {
      if (mounted) _toast('발송 실패: $e');
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  void _toast(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg, style: const TextStyle(fontSize: 13)),
        behavior: SnackBarBehavior.floating,
        duration: const Duration(seconds: 2),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.close, size: 22),
          onPressed: () => context.pop(),
        ),
        title: const Text('쪽지 쓰기', style: AppText.headerTitle),
        actions: [
          TextButton(
            onPressed: _sending ? null : _send,
            child: _sending
              ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2))
              : Text('보내기',
                  style: TextStyle(
                    color: _recipients.isNotEmpty && _content.text.trim().isNotEmpty
                      ? AppColors.primary : AppColors.text3,
                    fontSize: 14, fontWeight: FontWeight.w500,
                  ),
                ),
          ),
        ],
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // 받는 사람
          InkWell(
            onTap: _pickRecipients,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              decoration: const BoxDecoration(
                border: Border(bottom: BorderSide(color: AppColors.divider, width: 0.5)),
              ),
              child: Row(
                children: [
                  const SizedBox(
                    width: 60,
                    child: Text('받는 사람',
                      style: TextStyle(fontSize: 12, color: AppColors.text2),
                    ),
                  ),
                  Expanded(
                    child: _recipients.isEmpty
                      ? const Text('탭하여 선택',
                          style: TextStyle(fontSize: 13, color: AppColors.text3),
                        )
                      : Wrap(
                          spacing: 4, runSpacing: 4,
                          children: [
                            for (final u in _recipients)
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                decoration: BoxDecoration(
                                  color: AppColors.bgTertiary,
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Text(u.username,
                                  style: const TextStyle(fontSize: 11, color: AppColors.text1),
                                ),
                              ),
                          ],
                        ),
                  ),
                  const Icon(Icons.chevron_right, size: 18, color: AppColors.text3),
                ],
              ),
            ),
          ),
          // 제목
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: AppColors.divider, width: 0.5)),
            ),
            child: Row(
              children: [
                const SizedBox(
                  width: 60,
                  child: Text('제목', style: TextStyle(fontSize: 12, color: AppColors.text2)),
                ),
                Expanded(
                  child: TextField(
                    controller: _subject,
                    decoration: const InputDecoration(
                      hintText: '제목 (선택)',
                      border: InputBorder.none, isDense: true,
                    ),
                    style: const TextStyle(fontSize: 13, color: AppColors.text1),
                  ),
                ),
              ],
            ),
          ),
          // 내용
          Expanded(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: TextField(
                controller: _content,
                maxLines: null,
                expands: true,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(
                  hintText: '내용을 입력하세요...',
                  border: InputBorder.none,
                ),
                style: const TextStyle(fontSize: 13, color: AppColors.text1),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _RecipientPickerSheet extends ConsumerStatefulWidget {
  final List<User> initial;
  const _RecipientPickerSheet({required this.initial});

  @override
  ConsumerState<_RecipientPickerSheet> createState() => _RecipientPickerSheetState();
}

class _RecipientPickerSheetState extends ConsumerState<_RecipientPickerSheet> {
  final Set<String> _selected = {};
  String _query = '';

  @override
  void initState() {
    super.initState();
    _selected.addAll(widget.initial.map((u) => u.id));
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(usersProvider.notifier).load();
    });
  }

  @override
  Widget build(BuildContext context) {
    final all = ref.watch(usersProvider);
    final list = _query.isEmpty
      ? all
      : all.where(
          (u) =>
              u.username.toLowerCase().contains(_query.toLowerCase()) ||
              (u.tenantName ?? '').toLowerCase().contains(_query.toLowerCase()),
        ).toList();

    return SizedBox(
      height: MediaQuery.of(context).size.height * 0.8,
      child: Column(
        children: [
          const SizedBox(height: 8),
          Container(
            width: 36, height: 4,
            decoration: BoxDecoration(
              color: AppColors.border1, borderRadius: BorderRadius.circular(2),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
            child: Row(
              children: [
                const Text('받는 사람 선택',
                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
                ),
                const Spacer(),
                Text('${_selected.length}명',
                  style: const TextStyle(fontSize: 12, color: AppColors.text2),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: TextField(
              decoration: const InputDecoration(
                hintText: '이름·회사 검색',
                prefixIcon: Icon(Icons.search, size: 18),
                isDense: true,
              ),
              onChanged: (v) => setState(() => _query = v.trim()),
            ),
          ),
          Expanded(
            child: list.isEmpty
              ? const Center(child: Text('검색 결과 없음', style: TextStyle(color: AppColors.text3)))
              : ListView.builder(
                  itemCount: list.length,
                  itemBuilder: (_, i) {
                    final u = list[i];
                    final selected = _selected.contains(u.id);
                    return InkWell(
                      onTap: () => setState(() {
                        if (selected) { _selected.remove(u.id); }
                        else { _selected.add(u.id); }
                      }),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                        child: Row(
                          children: [
                            Avatar(userId: u.id, name: u.username, size: 36),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Text(u.username, style: AppText.itemTitle),
                                      const SizedBox(width: 6),
                                      TenantBadge(type: u.memberType),
                                    ],
                                  ),
                                  Text(u.tenantName ?? '', style: AppText.itemSub),
                                ],
                              ),
                            ),
                            if (selected) const Icon(Icons.check_circle, color: AppColors.primary, size: 20)
                            else const Icon(Icons.circle_outlined, color: AppColors.border1, size: 20),
                          ],
                        ),
                      ),
                    );
                  },
                ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: SizedBox(
                width: double.infinity, height: 44,
                child: ElevatedButton(
                  onPressed: _selected.isEmpty ? null : () {
                    final result = all.where((u) => _selected.contains(u.id)).toList();
                    Navigator.pop(context, result);
                  },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.primary,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  ),
                  child: Text('선택 완료 (${_selected.length}명)'),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
