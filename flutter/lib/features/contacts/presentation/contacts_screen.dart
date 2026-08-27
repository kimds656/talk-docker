// 주소록 화면 — 직원 목록 + 검색 + 1:1 대화 시작.
// Bottom Nav 의 2번째 탭에서 진입.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';


import '../../../core/theme/app_colors.dart';
import '../../../core/utils/app_logger.dart';
import '../../../shared/widgets/app_avatar.dart';
import '../data/contact_user_model.dart';
import '../data/contacts_api.dart';
import '../state/contacts_state.dart';

class ContactsScreen extends ConsumerStatefulWidget {
  const ContactsScreen({super.key});

  @override
  ConsumerState<ContactsScreen> createState() => _ContactsScreenState();
}

class _ContactsScreenState extends ConsumerState<ContactsScreen> {
  final _searchCtrl = TextEditingController();

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final filtered = ref.watch(filteredContactsProvider);
    final all = ref.watch(contactsProvider);

    return Scaffold(
      backgroundColor: AppColors.gray100,
      body: SafeArea(
        child: Column(
          children: [
            _buildAppBar(all.valueOrNull?.length ?? 0),
            _buildSearchBar(),
            Expanded(child: _buildBody(filtered)),
          ],
        ),
      ),
    );
  }

  Widget _buildAppBar(int total) {
    return Container(
      color: Colors.white,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      child: Row(
        children: [
          const Text(
            '주소록',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w500,
              color: AppColors.gray800,
            ),
          ),
          if (total > 0) ...[
            const SizedBox(width: 6),
            Text(
              '$total',
              style: const TextStyle(
                fontSize: 11,
                color: AppColors.gray400,
              ),
            ),
          ],
          const Spacer(),
          IconButton(
            tooltip: '새로고침',
            onPressed: () => ref.read(contactsProvider.notifier).refresh(),
            icon: const Icon(
              Icons.refresh,
              size: 22,
              color: AppColors.gray600,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSearchBar() {
    return Container(
      color: Colors.white,
      padding: const EdgeInsets.fromLTRB(12, 4, 12, 10),
      child: Container(
        decoration: BoxDecoration(
          color: AppColors.gray100,
          borderRadius: BorderRadius.circular(10),
        ),
        child: TextField(
          controller: _searchCtrl,
          onChanged: (v) =>
              ref.read(contactSearchQueryProvider.notifier).state = v,
          style: const TextStyle(fontSize: 13),
          decoration: const InputDecoration(
            isDense: true,
            contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            border: InputBorder.none,
            enabledBorder: InputBorder.none,
            focusedBorder: InputBorder.none,
            hintText: '이름 / 회사 검색',
            hintStyle: TextStyle(fontSize: 12, color: AppColors.gray400),
            prefixIcon: Icon(Icons.search, size: 18, color: AppColors.gray400),
            prefixIconConstraints:
                BoxConstraints(minWidth: 30, minHeight: 30),
          ),
        ),
      ),
    );
  }

  Widget _buildBody(AsyncValue<List<ContactUser>> async) {
    return async.when(
      loading: () =>
          const Center(child: CircularProgressIndicator(strokeWidth: 2)),
      error: (e, _) => Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.cloud_off, size: 40, color: AppColors.gray400),
              const SizedBox(height: 8),
              const Text(
                '주소록을 불러올 수 없습니다',
                style: TextStyle(fontSize: 13, color: AppColors.gray600),
              ),
              const SizedBox(height: 4),
              Text(
                '$e',
                style: const TextStyle(fontSize: 10, color: AppColors.gray400),
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: 12),
              TextButton(
                onPressed: () => ref.read(contactsProvider.notifier).refresh(),
                child: const Text('다시 시도'),
              ),
            ],
          ),
        ),
      ),
      data: (users) {
        if (users.isEmpty) {
          return const Center(
            child: Text(
              '표시할 사용자가 없습니다',
              style: TextStyle(fontSize: 13, color: AppColors.gray400),
            ),
          );
        }
        return RefreshIndicator(
          onRefresh: () => ref.read(contactsProvider.notifier).refresh(),
          child: Container(
            color: Colors.white,
            child: ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              itemCount: users.length,
              separatorBuilder: (_, __) => const Divider(
                height: 0.5,
                indent: 70,
                color: AppColors.gray100,
              ),
              itemBuilder: (context, i) => _UserTile(user: users[i]),
            ),
          ),
        );
      },
    );
  }
}

// ────────────────────────────────────────────────────────
// 사용자 카드
// ────────────────────────────────────────────────────────
class _UserTile extends ConsumerWidget {
  const _UserTile({required this.user});

  final ContactUser user;

  Future<void> _onStartDirect(BuildContext context, WidgetRef ref) async {
    final messenger = ScaffoldMessenger.of(context);
    final api = ref.read(contactsApiProvider);

    unawaited(
      showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (_) =>
            const Center(child: CircularProgressIndicator(strokeWidth: 2)),
      ),
    );
    try {
      final result = await api.requestDirect(targetId: user.id);
      if (!context.mounted) return;
      Navigator.of(context, rootNavigator: true).pop(); // 진행 다이얼로그 닫기

      AppLogger.i('direct/request 결과: ${result.status} (room=${result.roomId})');

      if (result.roomId.isEmpty) {
        messenger.showSnackBar(
          SnackBar(content: Text('대화 시작 실패: ${result.message ?? "알 수 없는 오류"}')),
        );
        return;
      }

      // 안내: pending_sent 면 "요청 보냄" / created/reopened/already_exists 면 바로 방 진입
      if (result.status == 'pending_sent') {
        messenger.showSnackBar(
          SnackBar(content: Text('${user.displayName} 님에게 대화 요청을 보냈습니다')),
        );
        return;
      }

      // 정상 — 방으로 이동
      await context.push('/chat/${result.roomId}');
    } catch (e) {
      if (!context.mounted) return;
      Navigator.of(context, rootNavigator: true).pop();
      messenger.showSnackBar(SnackBar(content: Text('대화 시작 실패: $e')));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return InkWell(
      onTap: () => _showUserDetail(context, ref),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        child: Row(
          children: [
            AppAvatar(name: user.displayName, userId: user.id),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          user.displayName,
                          style: const TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w500,
                            color: AppColors.gray800,
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      if (user.memberType == 2) ...[
                        const SizedBox(width: 6),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 5,
                            vertical: 1,
                          ),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFEF3C7),
                            borderRadius: BorderRadius.circular(4),
                          ),
                          child: const Text(
                            '파트너',
                            style: TextStyle(
                              fontSize: 8,
                              color: Color(0xFF92400E),
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 1),
                  Text(
                    user.tenantName,
                    style: const TextStyle(fontSize: 10, color: AppColors.gray500),
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
            IconButton(
              tooltip: '대화 시작',
              onPressed: () => _onStartDirect(context, ref),
              icon: const Icon(
                Icons.chat_bubble_outline,
                size: 18,
                color: AppColors.primary,
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _showUserDetail(BuildContext context, WidgetRef ref) {
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (sheetCtx) {
        return SafeArea(
          child: Padding(
            padding:
                const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                AppAvatar(
                  name: user.displayName,
                  userId: user.id,
                  size: 64,
                ),
                const SizedBox(height: 12),
                Text(
                  user.displayName,
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w500,
                    color: AppColors.gray800,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  user.tenantName,
                  style: const TextStyle(fontSize: 11, color: AppColors.gray500),
                ),
                if (user.email?.isNotEmpty == true) ...[
                  const SizedBox(height: 2),
                  Text(
                    user.email!,
                    style: const TextStyle(fontSize: 11, color: AppColors.gray400),
                  ),
                ],
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton.icon(
                    icon: const Icon(Icons.chat_bubble_outline, size: 16),
                    label: const Text('1:1 대화 시작'),
                    onPressed: () {
                      Navigator.of(sheetCtx).pop();
                      _onStartDirect(context, ref);
                    },
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
