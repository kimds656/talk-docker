// 경로: lib/features/chat/widgets/message_bubble.dart
// 기능: 메시지 버블 — 텍스트/파일/이미지/통화기록 + 리액션 칩

import 'package:flutter/material.dart';

import '../../../theme/app_colors.dart';
import '../../../models/message.dart';
import '../../../utils/date_format.dart';
import '../../../widgets/avatar.dart';

class MessageBubble extends StatelessWidget {
  final Message message;
  final bool showAvatar;
  final VoidCallback? onLongPress;

  const MessageBubble({
    super.key,
    required this.message,
    required this.showAvatar,
    this.onLongPress,
  });

  @override
  Widget build(BuildContext context) {
    final isMine = message.isMine;

    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        mainAxisAlignment: isMine ? MainAxisAlignment.end : MainAxisAlignment.start,
        children: [
          if (!isMine) ...[
            if (showAvatar)
              Avatar(
                userId: message.senderId,
                name: message.senderName ?? '?',
                size: 30,
              )
            else
              const SizedBox(width: 34),
            const SizedBox(width: 6),
          ],
          if (isMine) _timeAndRead(),
          ConstrainedBox(
            constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.65),
            child: Column(
              crossAxisAlignment: isMine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
              children: [
                if (!isMine && showAvatar && message.senderName != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 2, left: 2),
                    child: Text(
                      message.senderName!,
                      style: const TextStyle(
                        fontSize: 11, fontWeight: FontWeight.w500, color: AppColors.text1,
                      ),
                    ),
                  ),
                if (message.replyTo != null) _buildReply(message.replyTo!, isMine),
                _buildContent(context, isMine),
                if (message.reactions.isNotEmpty) _buildReactions(),
              ],
            ),
          ),
          if (!isMine) _timeAndRead(),
        ],
      ),
    );
  }

  Widget _buildContent(BuildContext ctx, bool isMine) {
    return GestureDetector(
      onLongPress: onLongPress,
      child: switch (message.type) {
        MessageType.callRecord => _callBubble(isMine),
        MessageType.file       => _fileBubble(),
        MessageType.image      => _imageBubble(),
        MessageType.system     => _systemBubble(),
        MessageType.text       => _textBubble(isMine),
      },
    );
  }

  Widget _textBubble(bool isMine) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
    decoration: BoxDecoration(
      color: isMine ? AppColors.bubbleMine : AppColors.bubbleOther,
      borderRadius: BorderRadius.circular(12),
    ),
    child: Text(
      message.text ?? '',
      style: const TextStyle(fontSize: 13.5, color: AppColors.text1, height: 1.4),
    ),
  );

  Widget _callBubble(bool isMine) {
    final isVideo = message.callKind == CallKind.video;
    final dur = AppDate.callDuration(message.callDurationSec ?? 0);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: AppColors.bubbleCall,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(isVideo ? Icons.videocam : Icons.phone, color: Colors.white, size: 13),
          const SizedBox(width: 6),
          Text('종료 $dur',
            style: const TextStyle(color: Colors.white, fontSize: 11),
          ),
        ],
      ),
    );
  }

  Widget _fileBubble() {
    final f = message.file!;
    final kb = (f.sizeBytes / 1024).toStringAsFixed(1);
    final size = f.sizeBytes > 1024 * 1024
        ? '${(f.sizeBytes / 1024 / 1024).toStringAsFixed(1)} MB'
        : '$kb KB';
    return Container(
      padding: const EdgeInsets.all(10),
      constraints: const BoxConstraints(minWidth: 180),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 32, height: 32,
            decoration: BoxDecoration(
              color: AppColors.dangerBg,
              borderRadius: BorderRadius.circular(6),
            ),
            child: const Icon(Icons.picture_as_pdf, size: 18, color: AppColors.danger),
          ),
          const SizedBox(width: 8),
          Flexible(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(f.name,
                  style: const TextStyle(
                    fontSize: 12, fontWeight: FontWeight.w500, color: AppColors.text1,
                  ),
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                ),
                Text(size,
                  style: const TextStyle(fontSize: 10, color: AppColors.text3),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _imageBubble() => ClipRRect(
    borderRadius: BorderRadius.circular(12),
    child: Image.network(
      message.imageUrl ?? '',
      width: 180, height: 180, fit: BoxFit.cover,
      errorBuilder: (_, __, ___) => Container(
        width: 180, height: 180,
        color: AppColors.divider,
        alignment: Alignment.center,
        child: const Icon(Icons.broken_image, color: AppColors.text3),
      ),
    ),
  );

  Widget _systemBubble() => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
    decoration: BoxDecoration(
      color: Colors.white.withValues(alpha: 0.6),
      borderRadius: BorderRadius.circular(10),
    ),
    child: Text(message.text ?? '',
      style: const TextStyle(fontSize: 10, color: AppColors.text2),
    ),
  );

  Widget _buildReply(Message reply, bool isMine) => Container(
    margin: const EdgeInsets.only(bottom: 4),
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
    decoration: BoxDecoration(
      color: Colors.white.withValues(alpha: 0.7),
      border: const Border(left: BorderSide(color: AppColors.primary, width: 3)),
      borderRadius: BorderRadius.circular(8),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(reply.senderName ?? '',
          style: const TextStyle(fontSize: 10, fontWeight: FontWeight.w500, color: AppColors.primary),
        ),
        Text(reply.text ?? '',
          style: const TextStyle(fontSize: 11, color: AppColors.text2),
          maxLines: 1, overflow: TextOverflow.ellipsis,
        ),
      ],
    ),
  );

  Widget _buildReactions() => Padding(
    padding: const EdgeInsets.only(top: 4),
    child: Wrap(
      spacing: 4,
      children: message.reactions.map(
        (r) => Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppColors.border2),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(r.emoji, style: const TextStyle(fontSize: 11)),
              const SizedBox(width: 2),
              Text(
                '${r.userIds.length}',
                style: const TextStyle(fontSize: 10, color: AppColors.text2),
              ),
            ],
          ),
        ),
      ).toList(),
    ),
  );

  Widget _timeAndRead() => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 4),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (message.isMine && message.read)
          const Text('읽음', style: TextStyle(fontSize: 9, color: AppColors.text3)),
        Text(AppDate.messageTime(message.createdAt),
          style: const TextStyle(fontSize: 9, color: AppColors.text3),
        ),
      ],
    ),
  );
}
