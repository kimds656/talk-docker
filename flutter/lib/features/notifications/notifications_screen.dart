// 경로: lib/features/notifications/notifications_screen.dart
// 기능: 알림 목록 — read/delete/markAll

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_slidable/flutter_slidable.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../models/app_notification.dart';
import '../../utils/date_format.dart';
import 'state/notifications_state.dart';

class NotificationsScreen extends ConsumerStatefulWidget {
  const NotificationsScreen({super.key});

  @override
  ConsumerState<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends ConsumerState<NotificationsScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(notificationsProvider.notifier).load();
    });
  }

  @override
  Widget build(BuildContext context) {
    final feed = ref.watch(notificationsProvider);

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new, size: 20),
          onPressed: () => context.pop(),
        ),
        title: Text(
          feed.unread > 0 ? '알림 (${feed.unread})' : '알림',
          style: AppText.headerTitle,
        ),
        actions: [
          if (feed.unread > 0)
            TextButton(
              onPressed: () => ref.read(notificationsProvider.notifier).markAllRead(),
              child: const Text('모두 읽음',
                style: TextStyle(color: AppColors.primary, fontSize: 12),
              ),
            ),
        ],
      ),
      body: feed.items.isEmpty
        ? const Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.notifications_off_outlined, size: 48, color: AppColors.text3),
                SizedBox(height: 12),
                Text('알림이 없습니다', style: TextStyle(color: AppColors.text3, fontSize: 13)),
              ],
            ),
          )
        : RefreshIndicator(
            onRefresh: () => ref.read(notificationsProvider.notifier).load(force: true),
            child: ListView.builder(
              itemCount: feed.items.length,
              itemBuilder: (_, i) => _NotificationRow(notification: feed.items[i]),
            ),
          ),
    );
  }
}

class _NotificationRow extends ConsumerWidget {
  final AppNotification notification;
  const _NotificationRow({required this.notification});

  IconData _iconForType(String type) => switch (type) {
    'note' => Icons.mail_outline,
    'invite' => Icons.person_add_alt_1,
    'mention' => Icons.alternate_email,
    'erp_alert' => Icons.warning_amber,
    'rec_saved' => Icons.videocam,
    'rec_share' => Icons.share,
    _ => Icons.notifications,
  };

  Color _colorForType(String type) => switch (type) {
    'note' => AppColors.success,
    'invite' => AppColors.primary,
    'mention' => AppColors.warning,
    'erp_alert' => AppColors.danger,
    _ => AppColors.text2,
  };

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final color = _colorForType(notification.type);
    return Slidable(
      key: ValueKey(notification.id),
      endActionPane: ActionPane(
        motion: const BehindMotion(),
        children: [
          SlidableAction(
            onPressed: (_) => ref.read(notificationsProvider.notifier).delete(notification.id),
            backgroundColor: AppColors.danger,
            foregroundColor: Colors.white,
            icon: Icons.delete,
            label: '삭제',
          ),
        ],
      ),
      child: InkWell(
        onTap: () {
          if (!notification.read) {
            ref.read(notificationsProvider.notifier).markRead(notification.id);
          }
          if (notification.url != null && notification.url!.isNotEmpty) {
            context.push(notification.url!);
          }
        },
        child: Container(
          color: notification.read ? const Color(0xFFFAFBFD) : Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          decoration: const BoxDecoration(
            border: Border(bottom: BorderSide(color: AppColors.divider, width: 0.5)),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 36, height: 36,
                decoration: BoxDecoration(
                  color: color.withValues(alpha: 0.12),
                  shape: BoxShape.circle,
                ),
                alignment: Alignment.center,
                child: Icon(_iconForType(notification.type), size: 18, color: color),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(notification.title,
                            style: TextStyle(
                              fontSize: 13,
                              color: notification.read ? AppColors.text2 : AppColors.text1,
                              fontWeight: notification.read ? FontWeight.normal : FontWeight.w500,
                            ),
                          ),
                        ),
                        Text(AppDate.noteTime(notification.createdAt),
                          style: const TextStyle(fontSize: 10, color: AppColors.text3),
                        ),
                      ],
                    ),
                    const SizedBox(height: 3),
                    if (notification.body.isNotEmpty)
                      Text(notification.body,
                        style: const TextStyle(fontSize: 11, color: AppColors.text3),
                        maxLines: 2, overflow: TextOverflow.ellipsis,
                      ),
                  ],
                ),
              ),
              if (!notification.read)
                Container(
                  width: 6, height: 6,
                  margin: const EdgeInsets.only(left: 6, top: 6),
                  decoration: const BoxDecoration(
                    color: AppColors.primary, shape: BoxShape.circle,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
