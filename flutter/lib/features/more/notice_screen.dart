// 경로: lib/features/more/notice_screen.dart
// 기능: 공지사항 목록 + 상세 (실제 API)

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/notice.dart';
import '../../utils/date_format.dart';
import '../notices/state/notices_state.dart';

class NoticeScreen extends ConsumerStatefulWidget {
  const NoticeScreen({super.key});

  @override
  ConsumerState<NoticeScreen> createState() => _NoticeScreenState();
}

class _NoticeScreenState extends ConsumerState<NoticeScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(noticesProvider.notifier).load();
    });
  }

  void _showNoticeDetail(Notice notice) {
    if (!notice.read) {
      ref.read(noticesProvider.notifier).markRead(notice.id);
    }
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (_) => DraggableScrollableSheet(
        initialChildSize: 0.7,
        maxChildSize: 0.95,
        minChildSize: 0.4,
        expand: false,
        builder: (_, scroll) => Column(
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
                  if (notice.pinned)
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                        decoration: BoxDecoration(
                          color: AppColors.danger.withValues(alpha: 0.15),
                          borderRadius: BorderRadius.circular(3),
                        ),
                        child: const Text('중요',
                          style: TextStyle(
                            fontSize: 10, color: AppColors.danger, fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                    ),
                  Expanded(
                    child: Text(notice.title,
                      style: const TextStyle(
                        fontSize: 16, fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Row(
                children: [
                  Text(notice.authorName ?? '관리자',
                    style: const TextStyle(fontSize: 11, color: AppColors.text3),
                  ),
                  const SizedBox(width: 8),
                  Text(AppDate.noteTime(notice.createdAt),
                    style: const TextStyle(fontSize: 11, color: AppColors.text3),
                  ),
                ],
              ),
            ),
            const Divider(height: 16, color: AppColors.divider),
            Expanded(
              child: SingleChildScrollView(
                controller: scroll,
                padding: const EdgeInsets.all(16),
                child: Text(notice.content,
                  style: const TextStyle(fontSize: 13, height: 1.6, color: AppColors.text1),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(noticesProvider);

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new, size: 20),
          onPressed: () => context.pop(),
        ),
        title: Text(
          state.unreadCount > 0
            ? '공지사항 (${state.unreadCount})'
            : '공지사항',
          style: AppText.headerTitle,
        ),
      ),
      body: state.loading && state.notices.isEmpty
        ? const Center(child: CircularProgressIndicator(strokeWidth: 2.5))
        : state.notices.isEmpty
          ? const Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.campaign_outlined, size: 48, color: AppColors.text3),
                  SizedBox(height: 12),
                  Text('공지사항이 없습니다',
                    style: TextStyle(color: AppColors.text3, fontSize: 13),
                  ),
                ],
              ),
            )
          : RefreshIndicator(
              onRefresh: () => ref.read(noticesProvider.notifier).load(force: true),
              child: ListView.builder(
                itemCount: state.notices.length,
                itemBuilder: (_, i) {
                  final n = state.notices[i];
                  return InkWell(
                    onTap: () => _showNoticeDetail(n),
                    child: Container(
                      color: n.read ? const Color(0xFFFAFBFD) : Colors.white,
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                      decoration: const BoxDecoration(
                        border: Border(bottom: BorderSide(color: AppColors.divider, width: 0.5)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              if (n.pinned)
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                                  margin: const EdgeInsets.only(right: 6),
                                  decoration: BoxDecoration(
                                    color: AppColors.danger.withValues(alpha: 0.15),
                                    borderRadius: BorderRadius.circular(3),
                                  ),
                                  child: const Text('중요',
                                    style: TextStyle(
                                      fontSize: 9, color: AppColors.danger, fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                ),
                              Expanded(
                                child: Text(n.title,
                                  style: TextStyle(
                                    fontSize: 14,
                                    color: n.read ? AppColors.text2 : AppColors.text1,
                                    fontWeight: n.read ? FontWeight.normal : FontWeight.w500,
                                  ),
                                ),
                              ),
                              if (!n.read)
                                Container(
                                  width: 6, height: 6,
                                  decoration: const BoxDecoration(
                                    color: AppColors.primary, shape: BoxShape.circle,
                                  ),
                                ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text(n.content,
                            style: const TextStyle(fontSize: 12, color: AppColors.text3),
                            maxLines: 2, overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              Text(n.authorName ?? '관리자',
                                style: const TextStyle(fontSize: 10, color: AppColors.text3),
                              ),
                              const SizedBox(width: 6),
                              Text('· ${AppDate.noteTime(n.createdAt)}',
                                style: const TextStyle(fontSize: 10, color: AppColors.text3),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
    );
  }
}
