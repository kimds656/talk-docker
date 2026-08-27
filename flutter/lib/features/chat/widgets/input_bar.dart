// 경로: lib/features/chat/widgets/input_bar.dart
// 기능: 메시지 입력바 — 웹 client/src/components/chat/InputBar.jsx 로직 Flutter 포팅
//
// 방 status 에 따른 배너 (웹과 동일):
//   pre_request      → _PreRequestBanner  (요청 보내기 버튼)
//   pending_sent     → _PendingSentBanner (수락 대기 / 취소 버튼)
//   pending          → _PendingBanner     (수락 / 거절 버튼)
//   request_cancelled→ _RequestCancelledBanner (재요청 버튼)
//   rejected         → _RejectedBanner   (재요청 버튼)
//   closed           → _ClosedBanner     (재요청 버튼)
//   blocked / blocked_by_me → 차단 안내 텍스트
//   null             → 정상 입력

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../models/chat_room.dart';
import '../../../models/user.dart';
import '../../../providers/auth_provider.dart';
import '../../../providers/chat_provider.dart';
import '../../../theme/app_colors.dart';

class InputBar extends ConsumerStatefulWidget {
  final ChatRoom room;
  final ValueChanged<String> onSend;
  final VoidCallback onAttach;

  const InputBar({
    super.key,
    required this.room,
    required this.onSend,
    required this.onAttach,
  });

  @override
  ConsumerState<InputBar> createState() => _InputBarState();
}

class _InputBarState extends ConsumerState<InputBar> {
  final _controller = TextEditingController();
  final _focus = FocusNode();
  bool _hasText = false;

  @override
  void initState() {
    super.initState();
    _controller.addListener(() {
      final has = _controller.text.trim().isNotEmpty;
      if (has != _hasText) setState(() => _hasText = has);
    });
  }

  @override
  void dispose() {
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _send() {
    final t = _controller.text.trim();
    if (t.isEmpty) return;
    widget.onSend(t);
    _controller.clear();
  }

  @override
  Widget build(BuildContext context) {
    final room = widget.room;
    final isDisabled = room.isInputDisabled;

    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: AppColors.border2, width: 0.5)),
      ),
      padding: EdgeInsets.fromLTRB(
        8, 6, 8, MediaQuery.of(context).padding.bottom + 6,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // ── 상태별 배너 ──
          if (room.isPreRequest)       _PreRequestBanner(room: room),
          if (room.isPendingSent)      _PendingSentBanner(room: room),
          if (room.isPending)          _PendingBanner(room: room),
          if (room.isRequestCancelled) _RequestCancelledBanner(room: room),
          if (room.isRejected)         _RejectedBanner(room: room),
          if (room.isClosed)           _ClosedBanner(room: room),
          if (room.isBlocked || room.isBlockedByMe) _BlockedText(room: room),

          // ── 입력 행 ──
          Opacity(
            opacity: isDisabled ? 0.4 : 1.0,
            child: AbsorbPointer(
              absorbing: isDisabled,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  IconButton(
                    icon: const Icon(
                      Icons.add_circle_outline,
                      size: 22,
                      color: AppColors.text2,
                    ),
                    onPressed: isDisabled ? null : widget.onAttach,
                  ),
                  Expanded(
                    child: Container(
                      constraints: const BoxConstraints(maxHeight: 120),
                      decoration: BoxDecoration(
                        color: AppColors.bgTertiary,
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: TextField(
                        controller: _controller,
                        focusNode: _focus,
                        enabled: !isDisabled,
                        maxLines: null,
                        keyboardType: TextInputType.multiline,
                        textInputAction: TextInputAction.newline,
                        style: const TextStyle(
                          fontSize: 14,
                          color: AppColors.text1,
                        ),
                        decoration: InputDecoration(
                          hintText: _hintText(room),
                          hintStyle: const TextStyle(
                            fontSize: 13,
                            color: AppColors.text2,
                          ),
                          border: InputBorder.none,
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 10,
                          ),
                        ),
                        onSubmitted: isDisabled ? null : (_) => _send(),
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  AnimatedOpacity(
                    opacity: _hasText ? 1.0 : 0.4,
                    duration: const Duration(milliseconds: 150),
                    child: IconButton(
                      icon: Icon(
                        Icons.send_rounded,
                        size: 22,
                        color: _hasText && !isDisabled
                            ? AppColors.primary
                            : AppColors.text2,
                      ),
                      onPressed: (_hasText && !isDisabled) ? _send : null,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  String _hintText(ChatRoom room) {
    if (room.isPendingSent || room.isRequestCancelled) return '대화를 시작할 수 없습니다';
    if (room.isPreRequest) return '요청 보내기 버튼을 클릭하면 대화 요청이 발송됩니다';
    if (room.isPending) return '요청을 수락하면 메시지를 보낼 수 있습니다';
    return '메시지 입력...';
  }
}

// ── 요청 전 배너 (A측 — pre_request) ──────────────────────────
// 웹: PreRequestBar
class _PreRequestBanner extends ConsumerStatefulWidget {
  final ChatRoom room;
  const _PreRequestBanner({required this.room});
  @override
  ConsumerState<_PreRequestBanner> createState() => _PreRequestBannerState();
}

class _PreRequestBannerState extends ConsumerState<_PreRequestBanner> {
  bool _busy = false;
  bool _sent = false;

  Future<void> _send() async {
    if (_busy || _sent) return;
    setState(() => _busy = true);
    try {
      // 웹: ws.send({ type:'message', msgType:'system_request', content:'1:1 대화를 요청합니다.' })
      ref.read(messagesProvider(widget.room.id).notifier).sendRequestMessage();
      // 클라이언트 상태: pre_request → pending_sent
      ref.read(roomsProvider.notifier).updateRoomStatus(widget.room.id, 'pending_sent');
      if (mounted) setState(() => _sent = true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('요청 실패: $e'), behavior: SnackBarBehavior.floating),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.room.peer?.username ?? widget.room.name;

    return _StatusBanner(
      color: const Color(0xFFEFF6FF),
      borderColor: const Color(0xFFBFDBFE),
      icon: Icons.chat_bubble_outline,
      iconColor: const Color(0xFF3B82F6),
      title: '$name님과 처음 대화를 시작합니다',
      subtitle: _sent ? '요청을 보냈습니다. 수락 대기 중...' : '요청 보내기 버튼을 클릭하면 대화 요청이 발송됩니다',
      subtitleColor: const Color(0xFF1E40AF),
      trailing: _sent ? null : ElevatedButton(
        onPressed: _busy ? null : _send,
        style: ElevatedButton.styleFrom(
          backgroundColor: _busy ? const Color(0xFF93C5FD) : const Color(0xFF3B82F6),
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(7)),
          textStyle: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
        ),
        child: Text(_busy ? '전송 중...' : '요청 보내기'),
      ),
    );
  }
}

// ── 요청 발신 대기 배너 (A측 — pending_sent) ─────────────────
// 웹: PendingSentBar
class _PendingSentBanner extends ConsumerStatefulWidget {
  final ChatRoom room;
  const _PendingSentBanner({required this.room});
  @override
  ConsumerState<_PendingSentBanner> createState() => _PendingSentBannerState();
}

class _PendingSentBannerState extends ConsumerState<_PendingSentBanner> {
  bool _busy = false;

  Future<void> _cancel() async {
    final name = widget.room.peer?.username ?? widget.room.name;
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('요청 취소'),
        content: Text('$name님에게 보낸 채팅 요청을 취소하시겠습니까?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('아니요')),
          TextButton(onPressed: () => Navigator.pop(context, true),  child: const Text('취소')),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => _busy = true);
    try {
      await ref.read(roomsProvider.notifier).cancelDirectRequest(widget.room.id);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('취소 실패: $e'), behavior: SnackBarBehavior.floating),
        );
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.room.peer?.username ?? widget.room.name;
    return _StatusBanner(
      color: const Color(0xFFF0F7FF),
      borderColor: const Color(0xFFBFDBFE),
      iconText: name.isNotEmpty ? name[0].toUpperCase() : '?',
      iconTextColor: const Color(0xFF1D4ED8),
      title: '$name님에게 1:1 채팅 요청을 보냈습니다',
      subtitle: '수락 대기 중 — 상대방이 수락하면 대화가 시작됩니다',
      subtitleColor: const Color(0xFF1E40AF),
      trailing: OutlinedButton(
        onPressed: _busy ? null : _cancel,
        style: OutlinedButton.styleFrom(
          foregroundColor: const Color(0xFF6366F1),
          side: const BorderSide(color: Color(0xFFBFDBFE)),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(7)),
          textStyle: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
        ),
        child: Text(_busy ? '취소 중...' : '요청 취소'),
      ),
    );
  }
}

// ── 수락 대기 배너 (B측 — pending) ───────────────────────────
// 웹: PendingRequestBar
class _PendingBanner extends ConsumerStatefulWidget {
  final ChatRoom room;
  const _PendingBanner({required this.room});
  @override
  ConsumerState<_PendingBanner> createState() => _PendingBannerState();
}

class _PendingBannerState extends ConsumerState<_PendingBanner> {
  bool _busy = false;

  Future<void> _accept() async {
    setState(() => _busy = true);
    try {
      await ref.read(roomsProvider.notifier).acceptDirect(widget.room.id);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('수락 실패: $e'), behavior: SnackBarBehavior.floating),
        );
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _reject() async {
    final name = widget.room.requesterName ?? widget.room.peer?.username ?? '상대방';
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('요청 거절'),
        content: Text('$name님의 채팅 요청을 거절하시겠습니까?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('아니요')),
          TextButton(onPressed: () => Navigator.pop(context, true),  child: const Text('거절')),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => _busy = true);
    try {
      await ref.read(roomsProvider.notifier).rejectDirect(widget.room.id);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('거절 실패: $e'), behavior: SnackBarBehavior.floating),
        );
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.room.requesterName
        ?? widget.room.peer?.username
        ?? '상대방';
    return _StatusBanner(
      color: const Color(0xFFFFFBF0),
      borderColor: const Color(0xFFFDE68A),
      iconText: name.isNotEmpty ? name[0].toUpperCase() : '?',
      iconTextColor: const Color(0xFFB45309),
      title: '$name님이 1:1 채팅을 요청했습니다',
      subtitle: '수락하면 대화를 시작할 수 있습니다',
      subtitleColor: const Color(0xFF92400E),
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          ElevatedButton(
            onPressed: _busy ? null : _accept,
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.primary,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(7)),
              textStyle: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
            ),
            child: const Text('✓ 수락'),
          ),
          const SizedBox(width: 5),
          OutlinedButton(
            onPressed: _busy ? null : _reject,
            style: OutlinedButton.styleFrom(
              foregroundColor: AppColors.text2,
              side: const BorderSide(color: AppColors.border2),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(7)),
              textStyle: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
            ),
            child: const Text('거절'),
          ),
        ],
      ),
    );
  }
}

// ── 요청 취소됨 배너 (B측 — request_cancelled) ───────────────
// 웹: RequestCancelledBar
class _RequestCancelledBanner extends ConsumerStatefulWidget {
  final ChatRoom room;
  const _RequestCancelledBanner({required this.room});
  @override
  ConsumerState<_RequestCancelledBanner> createState() => _RequestCancelledBannerState();
}

class _RequestCancelledBannerState extends ConsumerState<_RequestCancelledBanner> {
  bool _busy = false;
  bool _sent = false;

  Future<void> _reRequest() async {
    if (_busy || _sent) return;
    setState(() => _busy = true);
    try {
      final myId = ref.read(authProvider).user?.id;
      final otherId = widget.room.memberIds.firstWhere(
        (id) => id != myId, orElse: () => '',
      );
      if (otherId.isEmpty) return;
      final room = await ref.read(roomsProvider.notifier).startDirect(
        User(id: otherId, username: '', email: '', memberType: MemberType.tenant),
      );
      if (room != null) {
        ref.read(roomsProvider.notifier).updateRoomStatus(room.id, 'pending_sent');
      }
      if (mounted) setState(() => _sent = true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('요청 실패: $e'), behavior: SnackBarBehavior.floating),
        );
        setState(() => _busy = false);
      }
    } finally {
      if (mounted && !_sent) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.room.peer?.username ?? widget.room.name;
    return _StatusBanner(
      color: const Color(0xFFFDF6EC),
      borderColor: const Color(0xFFFCD34D),
      icon: Icons.info_outline,
      iconColor: const Color(0xFFB45309),
      title: '$name님이 채팅 요청을 취소했습니다',
      subtitle: _sent ? '요청을 보냈습니다. 상대방의 수락을 기다려주세요.' : '대화를 원하시면 새로 채팅 요청을 보내세요.',
      subtitleColor: const Color(0xFF92400E),
      trailing: _sent ? const Icon(Icons.check_circle, color: Color(0xFF16A34A), size: 18) : ElevatedButton(
        onPressed: _busy ? null : _reRequest,
        style: ElevatedButton.styleFrom(
          backgroundColor: AppColors.primary,
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(7)),
          textStyle: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
        ),
        child: Text(_busy ? '전송 중...' : '채팅 요청'),
      ),
    );
  }
}

// ── 거절됨 배너 (A측 — rejected) ─────────────────────────────
// 웹: RejectedBar
class _RejectedBanner extends ConsumerStatefulWidget {
  final ChatRoom room;
  const _RejectedBanner({required this.room});
  @override
  ConsumerState<_RejectedBanner> createState() => _RejectedBannerState();
}

class _RejectedBannerState extends ConsumerState<_RejectedBanner> {
  bool _busy = false;
  bool _done = false;

  Future<void> _reRequest() async {
    if (_busy || _done) return;
    setState(() => _busy = true);
    try {
      final myId = ref.read(authProvider).user?.id;
      final otherId = widget.room.memberIds.firstWhere(
        (id) => id != myId, orElse: () => '',
      );
      if (otherId.isEmpty) return;
      final room = await ref.read(roomsProvider.notifier).startDirect(
        User(id: otherId, username: '', email: '', memberType: MemberType.tenant),
      );
      if (room != null) {
        ref.read(roomsProvider.notifier).updateRoomStatus(room.id, 'pre_request');
      }
      if (mounted) setState(() => _done = true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('재요청 실패: $e'), behavior: SnackBarBehavior.floating),
        );
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.room.rejectedBy
        ?? widget.room.peer?.username
        ?? '상대방';
    return _StatusBanner(
      color: const Color(0xFFFEF2F2),
      borderColor: const Color(0xFFFECACA),
      icon: Icons.cancel_outlined,
      iconColor: const Color(0xFFDC2626),
      title: '$name님이 요청을 거절했습니다',
      subtitle: _done ? '재요청을 보냈습니다.' : '재요청하면 다시 대화를 시작할 수 있습니다',
      subtitleColor: const Color(0xFFB91C1C),
      trailing: _done ? null : ElevatedButton(
        onPressed: _busy ? null : _reRequest,
        style: ElevatedButton.styleFrom(
          backgroundColor: const Color(0xFFDC2626),
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(7)),
          textStyle: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
        ),
        child: Text(_busy ? '요청 중...' : '재요청'),
      ),
    );
  }
}

// ── 닫힘 배너 (closed) ───────────────────────────────────────
// 웹: ClosedRoomBar
class _ClosedBanner extends ConsumerStatefulWidget {
  final ChatRoom room;
  const _ClosedBanner({required this.room});
  @override
  ConsumerState<_ClosedBanner> createState() => _ClosedBannerState();
}

class _ClosedBannerState extends ConsumerState<_ClosedBanner> {
  bool _busy = false;
  bool _done = false;

  Future<void> _reRequest() async {
    if (_busy || _done) return;
    setState(() => _busy = true);
    try {
      final myId = ref.read(authProvider).user?.id;
      final otherId = widget.room.memberIds.firstWhere(
        (id) => id != myId, orElse: () => '',
      );
      if (otherId.isEmpty) return;
      final room = await ref.read(roomsProvider.notifier).startDirect(
        User(id: otherId, username: '', email: '', memberType: MemberType.tenant),
      );
      if (room != null) {
        ref.read(roomsProvider.notifier).updateRoomStatus(room.id, 'pending_sent');
      }
      if (mounted) setState(() => _done = true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('재요청 실패: $e'), behavior: SnackBarBehavior.floating),
        );
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.room.peer?.username ?? widget.room.name;
    return _StatusBanner(
      color: const Color(0xFFF8F8F8),
      borderColor: AppColors.border2,
      iconText: name.isNotEmpty ? name[0].toUpperCase() : '?',
      iconTextColor: AppColors.text2,
      title: '$name님이 채팅방을 나갔습니다',
      subtitle: _done ? '재요청을 보냈습니다. 수락을 기다리는 중입니다.' : '재요청하면 대화를 다시 시작할 수 있습니다',
      subtitleColor: AppColors.text2,
      trailing: _done
          ? const Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.check_circle, color: Color(0xFF16A34A), size: 14),
                SizedBox(width: 4),
                Text(
                  '요청 전송됨',
                  style: TextStyle(
                    fontSize: 11,
                    color: Color(0xFF16A34A),
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            )
          : ElevatedButton(
              onPressed: _busy ? null : _reRequest,
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.primary,
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(7)),
                textStyle: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
              ),
              child: Text(_busy ? '요청 중...' : '재요청'),
            ),
    );
  }
}

// ── 차단 안내 ─────────────────────────────────────────────────
// 웹: isBlocked || isBlockedByMe 분기
class _BlockedText extends StatelessWidget {
  final ChatRoom room;
  const _BlockedText({required this.room});
  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: const Color(0xFFF5F5F5),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        room.isBlockedByMe
            ? '차단한 상대입니다. 메시지를 보낼 수 없습니다.'
            : '메시지 전송이 불가합니다. (차단됨)',
        style: const TextStyle(fontSize: 12, color: AppColors.text2),
        textAlign: TextAlign.center,
      ),
    );
  }
}

// ── 공통 배너 레이아웃 ─────────────────────────────────────────
class _StatusBanner extends StatelessWidget {
  final Color color;
  final Color borderColor;
  final IconData? icon;
  final Color? iconColor;
  final String? iconText;
  final Color? iconTextColor;
  final String title;
  final String subtitle;
  final Color subtitleColor;
  final Widget? trailing;

  const _StatusBanner({
    required this.color,
    required this.borderColor,
    this.icon,
    this.iconColor,
    this.iconText,
    this.iconTextColor,
    required this.title,
    required this.subtitle,
    required this.subtitleColor,
    this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: color,
        border: Border.all(color: borderColor, width: 1.5),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: [
          Container(
            width: 36, height: 36,
            decoration: BoxDecoration(
              color: iconColor?.withValues(alpha: 0.12) ?? iconTextColor?.withValues(alpha: 0.12),
              shape: BoxShape.circle,
            ),
            alignment: Alignment.center,
            child: icon != null
                ? Icon(icon, color: iconColor, size: 16)
                : Text(
                    iconText ?? '',
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: iconTextColor,
                    ),
                  ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                  style: const TextStyle(
                    fontSize: 12, fontWeight: FontWeight.w700,
                    color: AppColors.text1,
                  ),
                ),
                const SizedBox(height: 2),
                Text(subtitle,
                  style: TextStyle(fontSize: 10.5, color: subtitleColor),
                ),
              ],
            ),
          ),
          if (trailing != null) ...[
            const SizedBox(width: 8),
            trailing!,
          ],
        ],
      ),
    );
  }
}
