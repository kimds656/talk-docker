// 경로: lib/features/chat/widgets/message_action_sheet.dart
// 기능: 메시지 롱프레스 → 리액션 피커 + 액션 메뉴 (답장/전달/복사/고정/삭제)

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../theme/app_colors.dart';
import '../../../models/message.dart';

class MessageActionSheet extends StatelessWidget {
  final Message message;
  final VoidCallback onReply;
  final VoidCallback onForward;
  final VoidCallback onPin;
  final VoidCallback onDelete;
  final ValueChanged<String> onReaction;

  static const _emojis = ['👍', '❤️', '😂', '😮', '😢', '🔥'];

  const MessageActionSheet({
    super.key,
    required this.message,
    required this.onReply,
    required this.onForward,
    required this.onPin,
    required this.onDelete,
    required this.onReaction,
  });

  // 통화기록·시스템 메시지는 전달 불가
  bool get _canForward =>
      message.type != MessageType.callRecord &&
      message.type != MessageType.system;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // 리액션 피커
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(24),
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withValues(alpha: 0.15),
                  blurRadius: 12, offset: const Offset(0, 4),
                ),
              ],
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceAround,
              children: [
                ..._emojis.map(
                  (e) => InkWell(
                    borderRadius: BorderRadius.circular(20),
                    onTap: () {
                      HapticFeedback.lightImpact();
                      onReaction(e);
                      Navigator.pop(context);
                    },
                    child: Padding(
                      padding: const EdgeInsets.all(6),
                      child: Text(e, style: const TextStyle(fontSize: 22)),
                    ),
                  ),
                ),
                Container(
                  width: 28, height: 28,
                  decoration: const BoxDecoration(
                    color: AppColors.bgTertiary,
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.add, size: 14, color: AppColors.text2),
                ),
              ],
            ),
          ),
          // 액션 메뉴
          Container(
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(12),
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withValues(alpha: 0.15),
                  blurRadius: 12, offset: const Offset(0, 4),
                ),
              ],
            ),
            child: Column(
              children: [
                _action(
                  icon: Icons.reply, label: '답장',
                  onTap: () {
                    Navigator.pop(context);
                    onReply();
                  },
                ),
                _divider(),
                _action(
                  icon: Icons.share_outlined, label: '전달',
                  disabled: !_canForward,
                  onTap: () {
                    if (!_canForward) return;
                    Navigator.pop(context);
                    onForward();
                  },
                ),
                _divider(),
                _action(
                  icon: Icons.copy_outlined, label: '복사',
                  onTap: () {
                    Clipboard.setData(ClipboardData(text: message.text ?? ''));
                    Navigator.pop(context);
                  },
                ),
                _divider(),
                _action(
                  icon: message.pinned ? Icons.push_pin : Icons.push_pin_outlined,
                  label: message.pinned ? '고정 해제' : '고정',
                  onTap: () {
                    onPin();
                    Navigator.pop(context);
                  },
                ),
                if (message.isMine) ...[
                  _divider(),
                  _action(
                    icon: Icons.delete_outline, label: '삭제', danger: true,
                    onTap: () {
                      onDelete();
                      Navigator.pop(context);
                    },
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 8),
          // 취소
          GestureDetector(
            onTap: () => Navigator.pop(context),
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
              ),
              alignment: Alignment.center,
              child: const Text('취소',
                style: TextStyle(
                  fontSize: 14, fontWeight: FontWeight.w500, color: AppColors.primary,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _action({
    required IconData icon,
    required String label,
    required VoidCallback onTap,
    bool danger = false,
    bool disabled = false,
  }) {
    final color = disabled
      ? AppColors.text3
      : (danger ? AppColors.danger : AppColors.text1);
    final iconColor = disabled
      ? AppColors.text3
      : (danger ? AppColors.danger : AppColors.primary);

    return InkWell(
      onTap: disabled ? null : onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        child: Row(
          children: [
            Icon(icon, size: 18, color: iconColor),
            const SizedBox(width: 12),
            Text(label, style: TextStyle(fontSize: 13.5, color: color)),
          ],
        ),
      ),
    );
  }

  Widget _divider() => const Divider(height: 0.5, thickness: 0.5, color: AppColors.divider);
}
