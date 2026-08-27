// 경로: lib/features/chat/chat_room_screen.dart
// 기능: 채팅방
//   헤더 구성: [← 뒤로] [프로필] [방이름·[👤N(클릭)]·서브] [🔍] [≡]
//     - [👤 N] 은 방이름 바로 옆에 한 곳만 표시 (우측 별도 아이콘 제거)
//     - 그룹 채팅방에서만 표시, 클릭 시 멤버 현황 시트

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../models/chat_room.dart';
import '../../models/message.dart';
import '../../providers/chat_provider.dart';
import '../../utils/mock_data.dart';
import '../../widgets/avatar.dart';
import '../../widgets/group_avatar.dart';
import '../../widgets/tenant_badge.dart';
import 'widgets/message_bubble.dart';
import 'widgets/input_bar.dart';
import 'widgets/chat_drawer.dart';
import 'widgets/message_action_sheet.dart';
import 'widgets/attachment_sheet.dart';
import 'widgets/group_members_sheet.dart';

class ChatRoomScreen extends ConsumerStatefulWidget {
  final String roomId;
  const ChatRoomScreen({super.key, required this.roomId});

  @override
  ConsumerState<ChatRoomScreen> createState() => _ChatRoomScreenState();
}

class _ChatRoomScreenState extends ConsumerState<ChatRoomScreen> {
  final _scaffoldKey = GlobalKey<ScaffoldState>();
  final _scrollController = ScrollController();
  Message? _replyTo;

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 200),
          curve: Curves.easeOut,
        );
      }
    });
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

  void _showGroupMembers(ChatRoom room) {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => GroupMembersSheet(room: room),
    );
  }

  Future<void> _handleAttachment(AttachmentAction action) async {
    final notifier = ref.read(messagesProvider(widget.roomId).notifier);
    switch (action) {
      case AttachmentAction.note:
        if (mounted) await context.push('/note/compose');
        return;
      case AttachmentAction.schedule:
        await _pickAndSendSchedule(notifier);
        return;
      case AttachmentAction.location:
        notifier.send('📍 [현재 위치] 서울특별시 강남구 테헤란로 (mock)');
        _scrollToBottom();
        return;
      case AttachmentAction.businessCard:
        notifier.send('💼 [명함] 홍길동 · 영업팀 · DEMO 주식회사\n📧 user@demo.com');
        _scrollToBottom();
        return;
      case AttachmentAction.poll:
        await _composeAndSendPoll(notifier);
        return;
      case AttachmentAction.notice:
        await _composeAndSendNotice(notifier);
        return;
      case AttachmentAction.scheduledSend:
        await _pickScheduledSend();
        return;
      case AttachmentAction.photo:        _toast('갤러리 열기 — 준비 중'); break;
      case AttachmentAction.camera:       _toast('카메라 열기 — 준비 중'); break;
      case AttachmentAction.file:         _toast('파일 선택 — 준비 중'); break;
      case AttachmentAction.contact:      _toast('연락처 공유 — 준비 중'); break;
      case AttachmentAction.voiceMemo:    _toast('음성메모 녹음 — 준비 중'); break;
      case AttachmentAction.videoRecord:  _toast('동영상 촬영 — 준비 중'); break;
      case AttachmentAction.emoji:        _toast('이모티콘 — 준비 중'); break;
      case AttachmentAction.link:         await _composeAndSendLink(notifier); break;
      case AttachmentAction.transfer:     _toast('송금 — 준비 중'); break;
    }
  }

  Future<void> _pickAndSendSchedule(MessagesNotifier notifier) async {
    final now = DateTime.now();
    final date = await showDatePicker(
      context: context,
      initialDate: now.add(const Duration(days: 1)),
      firstDate: now,
      lastDate: now.add(const Duration(days: 365)),
    );
    if (date == null || !mounted) return;
    final time = await showTimePicker(
      context: context,
      initialTime: const TimeOfDay(hour: 14, minute: 0),
    );
    if (time == null) return;
    final dt = DateTime(date.year, date.month, date.day, time.hour, time.minute);
    final dateStr = '${dt.year}.${dt.month.toString().padLeft(2,'0')}.${dt.day.toString().padLeft(2,'0')}';
    final timeStr = '${dt.hour.toString().padLeft(2,'0')}:${dt.minute.toString().padLeft(2,'0')}';
    notifier.send('📅 [일정] $dateStr $timeStr');
    _scrollToBottom();
  }

  Future<void> _composeAndSendPoll(MessagesNotifier notifier) async {
    final titleCtrl = TextEditingController();
    final opt1Ctrl = TextEditingController();
    final opt2Ctrl = TextEditingController();
    final opt3Ctrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('투표 만들기', style: TextStyle(fontSize: 15)),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: titleCtrl, decoration: const InputDecoration(labelText: '질문', hintText: '예: 점심 메뉴는?')),
              TextField(controller: opt1Ctrl,  decoration: const InputDecoration(labelText: '항목 1')),
              TextField(controller: opt2Ctrl,  decoration: const InputDecoration(labelText: '항목 2')),
              TextField(controller: opt3Ctrl,  decoration: const InputDecoration(labelText: '항목 3 (선택)')),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('취소')),
          TextButton(onPressed: () => Navigator.pop(context, true),  child: const Text('만들기')),
        ],
      ),
    );
    if (ok != true) return;
    final title = titleCtrl.text.trim();
    final opts = [opt1Ctrl, opt2Ctrl, opt3Ctrl]
      .map((c) => c.text.trim()).where((t) => t.isNotEmpty).toList();
    if (title.isEmpty || opts.length < 2) {
      _toast('질문과 최소 2개의 항목이 필요합니다');
      return;
    }
    final msg = '📊 [투표] $title\n${opts.asMap().entries.map((e) => '  ${e.key + 1}. ${e.value}').join('\n')}';
    notifier.send(msg);
    _scrollToBottom();
  }

  Future<void> _composeAndSendNotice(MessagesNotifier notifier) async {
    final ctrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('공지 등록', style: TextStyle(fontSize: 15)),
        content: TextField(
          controller: ctrl, maxLines: 4,
          decoration: const InputDecoration(hintText: '채팅방에 표시할 공지를 입력하세요'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('취소')),
          TextButton(onPressed: () => Navigator.pop(context, true),  child: const Text('등록')),
        ],
      ),
    );
    if (ok != true) return;
    final text = ctrl.text.trim();
    if (text.isEmpty) return;
    notifier.send('📌 [공지]\n$text');
    _scrollToBottom();
  }

  Future<void> _composeAndSendLink(MessagesNotifier notifier) async {
    final ctrl = TextEditingController(text: 'https://');
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('링크 공유', style: TextStyle(fontSize: 15)),
        content: TextField(
          controller: ctrl, autofocus: true, keyboardType: TextInputType.url,
          decoration: const InputDecoration(hintText: 'URL 입력'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('취소')),
          TextButton(onPressed: () => Navigator.pop(context, true),  child: const Text('전송')),
        ],
      ),
    );
    if (ok != true) return;
    final url = ctrl.text.trim();
    if (url.isEmpty || url == 'https://') return;
    notifier.send('🔗 $url');
    _scrollToBottom();
  }

  Future<void> _pickScheduledSend() async {
    final now = DateTime.now();
    final date = await showDatePicker(
      context: context,
      initialDate: now.add(const Duration(hours: 1)),
      firstDate: now,
      lastDate: now.add(const Duration(days: 30)),
    );
    if (date == null || !mounted) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(now.add(const Duration(hours: 1))),
    );
    if (time == null) return;
    _toast('예약 전송 설정됨 — 메시지 입력 후 전송하세요');
  }

  @override
  Widget build(BuildContext context) {
    final room = ref.watch(roomByIdProvider(widget.roomId));
    final messages = ref.watch(messagesProvider(widget.roomId));

    if (room == null) {
      return const Scaffold(body: Center(child: Text('채팅방을 찾을 수 없습니다')));
    }

    return Scaffold(
      key: _scaffoldKey,
      backgroundColor: AppColors.bgChat,
      endDrawer: ChatDrawer(room: room),
      appBar: _buildHeader(room),
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            Expanded(child: _buildMessageList(messages)),
            if (_replyTo != null) _buildReplyPreview(),
            InputBar(
              room: room,
              onSend: (text) {
                ref.read(messagesProvider(widget.roomId).notifier)
                  .send(text, replyTo: _replyTo);
                setState(() => _replyTo = null);
                _scrollToBottom();
              },
              onAttach: _showAttachmentSheet,
            ),
          ],
        ),
      ),
    );
  }

  // ── 헤더: [<-] [프로필] [방이름 [👤N] 서브] [🔍] [≡] ──
  PreferredSizeWidget _buildHeader(ChatRoom room) {
    final isGroup = room.type == RoomType.group;

    return PreferredSize(
      preferredSize: const Size.fromHeight(54),
      child: Container(
        decoration: const BoxDecoration(
          color: AppColors.bgTertiary,
          border: Border(bottom: BorderSide(color: AppColors.border1, width: 0.5)),
        ),
        child: SafeArea(
          bottom: false,
          child: SizedBox(
            height: 54,
            child: Row(
              children: [
                IconButton(
                  icon: const Icon(Icons.arrow_back_ios_new, size: 20),
                  onPressed: () => context.pop(),
                ),
                // ① 프로필
                isGroup
                  ? GroupAvatar(
                      members: room.memberIds.map(MockData.userById).toList(),
                      size: 36,
                    )
                  : Avatar(
                      userId: room.peer?.id ?? room.id,
                      name: room.peer?.username ?? room.name,
                      online: room.peer?.online ?? false,
                      avatarBase64: room.peer?.avatarBase64,
                      size: 36,
                    ),
                const SizedBox(width: 8),
                // ② 방이름 + [👤 N] (그룹만, 방이름 바로 옆) + 서브
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text(room.name,
                              style: const TextStyle(
                                fontSize: 14, fontWeight: FontWeight.w500, color: AppColors.text1,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          // 그룹: 방이름 바로 옆에 [👤 N] (클릭 가능)
                          if (isGroup) ...[
                            const SizedBox(width: 6),
                            InkWell(
                              onTap: () => _showGroupMembers(room),
                              borderRadius: BorderRadius.circular(10),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    const Icon(Icons.people, size: 13, color: AppColors.text2),
                                    const SizedBox(width: 2),
                                    Text('${room.memberIds.length}',
                                      style: const TextStyle(
                                        fontSize: 12, fontWeight: FontWeight.w500, color: AppColors.text2,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ],
                          // 1:1: 태그
                          if (!isGroup && room.roomTag != null) ...[
                            const SizedBox(width: 6),
                            TenantBadge(type: room.roomTag!, fontSize: 8),
                          ],
                        ],
                      ),
                      // 서브 (1:1만)
                      if (!isGroup && room.peer != null) ...[
                        const SizedBox(height: 1),
                        Text(
                          room.peer!.online
                            ? '● 온라인 · ${room.peer!.tenantName ?? ''}'
                            : '오프라인 · ${room.peer!.tenantName ?? ''}',
                          style: TextStyle(
                            fontSize: 10,
                            color: room.peer!.online ? AppColors.success : AppColors.text2,
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ],
                    ],
                  ),
                ),
                // ③ 검색 / 메뉴
                IconButton(
                  icon: const Icon(Icons.search, size: 20),
                  onPressed: () => context.push('/search/chats'),
                ),
                IconButton(
                  icon: const Icon(Icons.menu, size: 20),
                  onPressed: () => _scaffoldKey.currentState?.openEndDrawer(),
                ),
                const SizedBox(width: 4),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildMessageList(List<Message> messages) {
    if (messages.isEmpty) {
      return const Center(
        child: Text(
          '대화를 시작해보세요',
          style: TextStyle(color: AppColors.text2, fontSize: 13),
        ),
      );
    }
    return ListView.builder(
      controller: _scrollController,
      padding: const EdgeInsets.all(12),
      itemCount: messages.length,
      itemBuilder: (_, i) {
        final m = messages[i];
        final showAvatar = !m.isMine &&
            (i == 0 || messages[i-1].senderId != m.senderId);
        return MessageBubble(
          message: m,
          showAvatar: showAvatar,
          onLongPress: () => _showActions(m),
        );
      },
    );
  }

  Widget _buildReplyPreview() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: AppColors.border2, width: 0.5)),
      ),
      child: Row(
        children: [
          Container(width: 3, height: 32, color: AppColors.primary),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(_replyTo!.senderName ?? '답장 중',
                  style: const TextStyle(
                    fontSize: 11, fontWeight: FontWeight.w500, color: AppColors.primary,
                  ),
                ),
                Text(_replyTo!.text ?? '',
                  style: const TextStyle(fontSize: 11, color: AppColors.text2),
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
          IconButton(
            icon: const Icon(Icons.close, size: 18),
            onPressed: () => setState(() => _replyTo = null),
          ),
        ],
      ),
    );
  }

  void _showActions(Message message) {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => MessageActionSheet(
        message: message,
        onReply: () => setState(() => _replyTo = message),
        onForward: () => context.push('/forward', extra: message),
        onPin: () => ref.read(messagesProvider(widget.roomId).notifier).togglePin(message.id),
        onDelete: () => ref.read(messagesProvider(widget.roomId).notifier).delete(message.id),
        onReaction: (emoji) => ref.read(messagesProvider(widget.roomId).notifier)
            .addReaction(message.id, emoji, 'me'),
      ),
    );
  }

  void _showAttachmentSheet() {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => AttachmentSheet(onAction: _handleAttachment),
    );
  }
}
