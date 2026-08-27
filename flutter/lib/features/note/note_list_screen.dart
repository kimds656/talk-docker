// 경로: lib/features/note/note_list_screen.dart
// 기능: 쪽지함 — 받은 / 보낸 / 별표 3탭 (실제 API)

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/note.dart';
import '../../utils/date_format.dart';
import '../../widgets/avatar.dart';
import '../notes/state/notes_state.dart';

class NoteListScreen extends ConsumerStatefulWidget {
  const NoteListScreen({super.key});

  @override
  ConsumerState<NoteListScreen> createState() => _NoteListScreenState();
}

class _NoteListScreenState extends ConsumerState<NoteListScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tab = TabController(length: 3, vsync: this);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(notesProvider.notifier).loadInbox();
    });
    _tab.addListener(() {
      if (!_tab.indexIsChanging) {
        switch (_tab.index) {
          case 0: ref.read(notesProvider.notifier).loadInbox(); break;
          case 1: ref.read(notesProvider.notifier).loadSent(); break;
          case 2: ref.read(notesProvider.notifier).loadStarred(force: true); break;
        }
      }
    });
  }

  @override
  void dispose() { _tab.dispose(); super.dispose(); }

  @override
  Widget build(BuildContext context) {
    final folders = ref.watch(notesProvider);

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        title: const Text('쪽지', style: AppText.headerTitle),
        actions: [
          IconButton(onPressed: () {}, icon: const Icon(Icons.search, size: 22)),
          IconButton(
            onPressed: () => context.push('/note/compose'),
            icon: const Icon(Icons.edit, size: 22),
          ),
          const SizedBox(width: 4),
        ],
        bottom: TabBar(
          controller: _tab,
          indicatorColor: AppColors.primary,
          labelColor: AppColors.primary,
          unselectedLabelColor: AppColors.text3,
          labelStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
          unselectedLabelStyle: const TextStyle(fontSize: 13),
          tabs: [
            Tab(
              text: folders.unreadCount > 0
                ? '받은쪽지 (${folders.unreadCount})'
                : '받은쪽지',
            ),
            const Tab(text: '보낸쪽지'),
            const Tab(text: '별표'),
          ],
        ),
      ),
      body: TabBarView(
        controller: _tab,
        children: [
          _buildList(folders.inbox, folders.loading, kind: 'inbox'),
          _buildList(folders.sent, folders.loading, kind: 'sent'),
          _buildList(folders.starred, folders.loading, kind: 'starred'),
        ],
      ),
      floatingActionButton: FloatingActionButton(
        heroTag: 'fab-note-list',
        onPressed: () => context.push('/note/compose'),
        backgroundColor: AppColors.primary,
        child: const Icon(Icons.edit, color: Colors.white),
      ),
    );
  }

  Widget _buildList(List<Note> notes, bool loading, {required String kind}) {
    if (loading && notes.isEmpty) {
      return const Center(child: CircularProgressIndicator(strokeWidth: 2.5));
    }
    if (notes.isEmpty) {
      return _buildEmpty(kind);
    }
    return RefreshIndicator(
      onRefresh: () async {
        switch (kind) {
          case 'inbox': await ref.read(notesProvider.notifier).loadInbox(force: true); break;
          case 'sent':  await ref.read(notesProvider.notifier).loadSent(force: true); break;
          case 'starred': await ref.read(notesProvider.notifier).loadStarred(force: true); break;
        }
      },
      child: ListView.builder(
        itemCount: notes.length,
        itemBuilder: (_, i) => _NoteRow(note: notes[i], folder: kind),
      ),
    );
  }

  Widget _buildEmpty(String kind) => Center(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(Icons.mail_outline, size: 48, color: AppColors.text3),
        const SizedBox(height: 12),
        Text(
          switch (kind) {
            'sent' => '보낸 쪽지가 없습니다',
            'starred' => '별표 쪽지가 없습니다',
            _ => '받은 쪽지가 없습니다',
          },
          style: const TextStyle(color: AppColors.text3, fontSize: 13),
        ),
      ],
    ),
  );
}

class _NoteRow extends ConsumerWidget {
  final Note note;
  final String folder;
  const _NoteRow({required this.note, required this.folder});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isInbox = folder == 'inbox' || folder == 'starred';
    final displayName = isInbox
      ? note.senderName
      : (note.recipients.isNotEmpty
          ? '${note.recipients.first.username}${note.recipients.length > 1 ? " 외 ${note.recipients.length - 1}명" : ""}'
          : (note.receiverName ?? ''));

    return InkWell(
      onTap: () async {
        if (isInbox && !note.read) {
          await ref.read(notesProvider.notifier).markRead(note.id);
        }
        // TODO: 쪽지 상세 화면
      },
      child: Container(
        color: (isInbox && !note.read) ? Colors.white : const Color(0xFFFAFBFD),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        decoration: const BoxDecoration(
          border: Border(bottom: BorderSide(color: AppColors.divider, width: 0.5)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Avatar(
              userId: isInbox ? note.senderId : (note.receiverId ?? ''),
              name: displayName,
              size: 36,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(displayName,
                        style: TextStyle(
                          fontSize: 13,
                          color: (isInbox && !note.read) ? AppColors.text1 : AppColors.text2,
                          fontWeight: (isInbox && !note.read) ? FontWeight.w500 : FontWeight.normal,
                        ),
                      ),
                      Text(AppDate.noteTime(note.sentAt),
                        style: const TextStyle(fontSize: 10, color: AppColors.text3),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  if (note.subject.isNotEmpty)
                    Text(note.subject,
                      style: TextStyle(
                        fontSize: 12,
                        color: (isInbox && !note.read) ? AppColors.text1 : AppColors.text2,
                        fontWeight: (isInbox && !note.read) ? FontWeight.w500 : FontWeight.normal,
                      ),
                    ),
                  const SizedBox(height: 3),
                  Text(note.body,
                    style: const TextStyle(fontSize: 11, color: AppColors.text3),
                    maxLines: 1, overflow: TextOverflow.ellipsis,
                  ),
                  if (note.attachmentCount > 0 || (isInbox && !note.read) || note.starred) ...[
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        if (note.attachmentCount > 0)
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                            decoration: BoxDecoration(
                              color: AppColors.warningBg,
                              borderRadius: BorderRadius.circular(3),
                            ),
                            child: Text('📎 ${note.attachmentCount}',
                              style: const TextStyle(fontSize: 10, color: AppColors.warning),
                            ),
                          ),
                        if (isInbox && !note.read) ...[
                          const SizedBox(width: 6),
                          const Text('● 안 읽음',
                            style: TextStyle(fontSize: 10, color: AppColors.success),
                          ),
                        ],
                        if (note.starred) ...[
                          const SizedBox(width: 6),
                          const Icon(Icons.star, size: 12, color: AppColors.warning),
                        ],
                      ],
                    ),
                  ],
                ],
              ),
            ),
            IconButton(
              icon: Icon(
                note.starred ? Icons.star : Icons.star_border,
                size: 18,
                color: note.starred ? AppColors.warning : AppColors.text3,
              ),
              constraints: const BoxConstraints(),
              padding: const EdgeInsets.all(8),
              onPressed: () => ref.read(notesProvider.notifier).toggleStar(note.id),
            ),
          ],
        ),
      ),
    );
  }
}
